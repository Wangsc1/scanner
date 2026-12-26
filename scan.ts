import { ImageRenderer } from 'scripting'
import { modified, renderImages, type Edits } from './editor'
import { imagePDF, writeImagePDF, type PDFLine } from './pdf'

let nextID = 0

// Count distinct compressed buffers, including any previous pages retained for rollback.
export const sessionBudget = 96 * 1024 * 1024
export function pageBytes(pages: Page[]) {
  const files = new Set<Data>()
  for (const p of pages) {
    files.add(p.original)
    files.add(p.working)
    files.add(p.result)
    if (p.comparison) files.add(p.comparison)
  }
  let bytes = 0
  for (const file of files) bytes += file.size
  return bytes
}

export type Page = {
  id: string
  original: Data
  edits?: Edits
  // While only turning, keep the exact JPEG and the edits that produced it.
  rotationBase?: Edits
  working: Data
  result: Data
  comparison?: Data
  text: string
  staleText?: boolean
  previousText?: { version: string, recognized?: string }
  status: 'ok' | 'empty' | 'pending' | 'edited'
}

// Keep only a few decoded images alive. Each page retains its original and final JPEG.
const decoded = new Map<Data, UIImage>()
let visibleData: Data | undefined

export function clearDisplayCache() {
  visibleData = undefined
  decoded.clear()
}

function decode(data: Data) {
  const cached = decoded.get(data)
  if (cached) return cached
  const image = UIImage.fromData(data)
  if (!image || !Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    throw new Error('无法读取高清图像。')
  }
  if (decoded.size >= 3) {
    for (const key of decoded.keys()) {
      if (key === visibleData) continue
      decoded.delete(key)
      break
    }
  }
  decoded.set(data, image)
  return image
}

export function picture(page: Page, comparing = false, visible = false) {
  const data = comparing && page.comparison ? page.comparison : page.result
  const image = decode(data)
  if (visible) visibleData = data
  return image
}

export function displayTurns(page: Page, comparing = false) {
  if (!page.rotationBase || !page.edits || (comparing && page.edits.mode === 'color')) return 0
  return (page.edits.turns - page.rotationBase.turns + 4) % 4
}

// Identify the exact pixels and orientation without retaining superseded image buffers.
const imageVersions = new WeakMap<Data, number>()
let nextVersion = 0
function imageVersion(page: Page) {
  if (!imageVersions.has(page.result)) imageVersions.set(page.result, ++nextVersion)
  return `${imageVersions.get(page.result)}:${displayTurns(page)}`
}

function syncText(page: Page, next: Page): Page {
  if (page.status === 'pending' && !page.previousText) return next
  const version = page.previousText?.version ?? imageVersion(page)
  const same = version === imageVersion(next)
  if (page.status === 'edited') {
    return { ...next, staleText: !same, previousText: same ? undefined : { version } }
  }
  if (page.result !== next.result) return { ...next, text: '', status: 'pending', previousText: undefined }
  const text = page.previousText?.recognized ?? page.text
  if (same) return { ...next, text, previousText: undefined, status: text ? 'ok' : 'empty' }
  return { ...next, text: '', status: 'pending', previousText: { version, recognized: text } }
}

export function rotatePage(page: Page): Page {
  const base = page.rotationBase ?? page.edits ?? modified(undefined, 'color')
  const nextTurn = modified(page.edits, 'rotate')
  const edits = nextTurn.turns === base.turns ? base : nextTurn
  const rotationBase = edits === base ? undefined : base
  const compareOriginal = edits.mode === 'color' && !edits.strokes?.length
  const comparison = compareOriginal ? (edits.turns || edits.crop === 'auto' || edits.crop === 'manual' ? page.original : undefined) : page.comparison
  const next = { ...page, edits, rotationBase, comparison }
  return syncText(page, next)
}

export type Region = { x: number, y: number, width: number, height: number }
type Point = { x: number, y: number }
type Candidate = {
  content: string, confidence: number, boundingBox: Region,
  corners?: { topLeft: Point, topRight: Point, bottomRight: Point, bottomLeft: Point }
}

// Probe the host, not the iOS version: older Scripting releases accept unknown options silently.
const vision = (typeof Vision === 'undefined' ? {} : Vision) as {
  getSupportedTextRecognitionLanguages?: () => string[]
  getCapabilities?: () => { requests: { text: { defaultRevision: number } } }
}
export const hasLineOCR = typeof vision.getSupportedTextRecognitionLanguages === 'function'

function languageOptions() {
  if (hasLineOCR) {
    try {
      const available = vision.getSupportedTextRecognitionLanguages!()
      const preferred = ['zh-Hans', 'en'].map(code => available.find(id => id === code || id.startsWith(code + '-')))
        .filter((id): id is string => !!id)
      const revision = vision.getCapabilities?.().requests.text.defaultRevision ?? 0
      if (preferred.length || available.length) return {
        recognitionLanguages: preferred.length ? preferred : [available[0]],
        ...(revision >= 3 ? { automaticallyDetectsLanguage: true } : {})
      }
    } catch { /* Older request revisions still support explicit languages. */ }
  }
  return { recognitionLanguages: ['zh-Hans', 'en'] }
}

function validBox(box: Region | undefined): box is Region {
  return !!box && [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
    box.x + box.width <= 1.000001 && box.y + box.height <= 1.000001
}

// Vision and the editor use opposite vertical origins, both relative to the full upright image.
function flip(box: Region): Region {
  return { x: box.x, y: Math.max(0, 1 - box.y - box.height), width: box.width, height: box.height }
}

async function readImage(image: UIImage, region?: Region, direction?: Direction) {
  if (region && (!hasLineOCR || !validBox(region))) throw new Error('无法使用此选区，请更新 Scripting 或重新框选。')
  const options = {
    recognitionLevel: 'accurate' as const, ...languageOptions(), ...direction, usesLanguageCorrection: true,
    minimumTextHeight: region ? 0 : 0.008, ...(region ? { regionOfInterest: flip(region) } : {})
  }
  return await Vision.recognizeText(image, options) as { text: string, candidates?: Candidate[] }
}

type Direction = { orientation: string | number } | { imageOrientation: string | number }
type Rotatable = UIImage & { rotated?: (degrees: number) => UIImage | null }
const verified = new Map<number, Promise<Direction | undefined>>()

function canSetDirection() {
  if (!hasLineOCR || typeof Device === 'undefined') return false
  const app = Device as typeof Device & { appVersion?: string, appBuildNumber?: string }
  const [major, minor, patch] = (app.appVersion ?? '').split('.').map(Number)
  if (major !== 3) return major > 3
  if (minor !== 3) return minor > 3
  return patch > 0 || (patch === 0 && parseInt(app.appBuildNumber ?? '', 10) >= 84)
}

// A successful call is not a capability check: older bridges silently discard unknown keys.
// Require the upright marker inside the requested ROI, in full-image coordinates.
async function verifyDirection(turns: number): Promise<Direction | undefined> {
  const marker = await ImageRenderer.drawToUIImage({ width: 480, height: 300 }, ctx => {
    ctx.font = 40
    ctx.fillStyle = 'black'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('SCAN', 156, 54)
    ctx.fillText('PAGE', 340, 232)
  }, { scale: 1, background: 'white', opaque: true }) as Rotatable
  const sample = marker.rotated?.(360 - turns * 90)
  if (!sample || sample.imageOrientation !== 'up') return
  const region = { x: 0.1, y: 0.02, width: 0.45, height: 0.32 }
  const name = ['up', 'right', 'down', 'left'][turns]
  const exif = [1, 6, 3, 8][turns]
  const candidates: Direction[] = [{ orientation: name }, { imageOrientation: name }, { orientation: exif }, { imageOrientation: exif }]
  for (const candidate of candidates) {
    try {
      const result = await readImage(sample, region, candidate)
      if (result.candidates?.length !== 1) continue
      const { content, boundingBox: box } = result.candidates[0]
      if (content.trim().toUpperCase() !== 'SCAN' || !validBox(box)) continue
      if (Math.abs(box.x + box.width / 2 - 0.325) < 0.065 && Math.abs(box.y + box.height / 2 - 0.82) < 0.065 &&
          box.width > 0.13 && box.width < 0.35 && box.height < 0.18) return candidate
    } catch { /* Unsupported representation; never try it on a document. */ }
  }
}

async function orientedOCR(image: UIImage, turns: number, region?: Region) {
  if (!turns) return readImage(image, region)
  // Do not assume how the host composes an override with non-upright EXIF.
  if (image.imageOrientation === 'up' && canSetDirection()) {
    if (!verified.has(turns)) {
      const check = verifyDirection(turns).catch(() => undefined).then(option => {
        console.log(`[scanner] OCR ${turns * 90}°：${option ? JSON.stringify(option) : '自检未通过，使用图像旋转'}`)
        return option
      })
      verified.set(turns, check)
    }
    const direction = await verified.get(turns)
    if (direction) {
      try { return await readImage(image, region, direction) } catch {
        verified.set(turns, Promise.resolve(undefined))
        console.log(`[scanner] OCR ${turns * 90}°：方向请求失败，改用图像旋转`)
      }
    }
  }
  const rotated = (image as Rotatable).rotated?.(turns * 90)
  if (rotated) return readImage(rotated, region)
}

async function readPage(page: Page, exact: boolean, region?: Region) {
  // Filtered images already include the turns baked in when they were rendered.
  const result = await orientedOCR(picture(page), displayTurns(page), region)
  if (result) return result
  if (exact) throw new Error('无法读取旋转后的成片，请还原方向后重试。')
  return readImage(decode((await renderImages(page.original, page.edits!))[0]))
}

export async function recognizeRegion(page: Page, region: Region) {
  const result = await readPage(page, true, region)
  // Never substitute the full transcript if the host omitted or ignored the region.
  const lines = (result.candidates ?? []).filter(line => {
    if (!validBox(line.boundingBox)) return false
    const b = flip(line.boundingBox), tolerance = 0.002
    return b.x >= region.x - tolerance && b.y >= region.y - tolerance &&
      b.x + b.width <= region.x + region.width + tolerance && b.y + b.height <= region.y + region.height + tolerance
  })
  const text = lines.map(line => line.content.trim()).filter(Boolean).join('\n')
  if (!text) throw new Error('选区中没有完整文字，请稍微扩大选区后再试。')
  return text
}

export async function textGuides(page: Page) {
  const source = decode(page.original)
  const turns = page.edits?.turns ?? 0
  const result = await orientedOCR(source, turns)
  if (!result) throw new Error('无法读取当前方向的原片，图片未更改。')
  const quads: number[][][] = []
  for (const { content, confidence, corners } of result.candidates ?? []) {
    if (!corners || !content.trim() || !(confidence >= 0.5)) continue
    const points = [corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft]
    if (!points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) continue
    const quad = points.map(p => [p.x, 1 - p.y])
    if (!quad.every(([x, y], i) => {
      const [u, v] = quad[(i + 1) % 4], [a, b] = quad[(i + 2) % 4]
      return (u - x) * (b - y) > (v - y) * (a - x)
    })) continue
    // Unlike the ROI and PDF, the enhancement mask is stored on the unturned original.
    quads.push(quad.map(([x, y]) => {
      for (let i = 0; i < turns; i++) [x, y] = [y, 1 - x]
      return [x, y]
    }))
    if (quads.length === 512) break
  }
  if (!quads.length) throw new Error('未找到可靠的文字行，图片未更改。可使用普通「智能高清」。')
  return quads
}

export async function recognize(page: Page): Promise<Page> {
  const result = await readPage(page, false)
  const text = result.text.trim()
  return { ...page, text, staleText: false, previousText: undefined, status: text ? 'ok' : 'empty' }
}

function pageFromJPEG(jpeg: Data, thumbnail = true): Page {
  const image = decode(jpeg)
  const size = Math.max(image.width, image.height) * image.scale
  const working = thumbnail && size > 900 ? image.preparingThumbnail({ width: 900, height: 900 })?.toJPEGData(0.94) ?? jpeg : jpeg
  return { id: String(++nextID), original: jpeg, working, result: jpeg, text: '', status: 'pending' }
}

export function preparePage(image: UIImage): Page {
  const size = Math.max(image.width, image.height) * image.scale
  const normalized = image.imageOrientation === 'up' ? image : image.preparingThumbnail({ width: size, height: size }) ?? image
  const jpeg = normalized.toJPEGData(0.98)
  if (!jpeg) throw new Error('无法转换照片，请换一张试试。')
  return pageFromJPEG(jpeg)
}

export function prepareShot(jpeg: Data): Page {
  try { return pageFromJPEG(jpeg) } catch {
    // Retry from the accepted JPEG without any optional thumbnail work.
    return pageFromJPEG(jpeg, false)
  }
}

export function applyEdit(page: Page, jpeg: Data, edits?: Edits, before?: Data): Page {
  decode(jpeg)
  if (before) decode(before)
  const geometryChanged = edits && (edits.turns !== 0 || edits.points.some(([x, y], i) =>
    Math.abs(x - (i === 1 || i === 2 ? 1 : 0)) > 1e-6 || Math.abs(y - (i >= 2 ? 1 : 0)) > 1e-6))
  const comparison = before ?? (geometryChanged && !edits?.strokes?.length ? page.original : undefined)
  const next = { ...page, edits, rotationBase: undefined, result: jpeg, comparison }
  return syncText(page, next)
}

export async function copyText(pages: Page[], firstPage = 1, onRecognized?: (page: Page, index: number) => void) {
  const stale = pages.flatMap((p, i) => p.staleText && p.text.trim() ? [i] : [])
  const numbers = (indices: number[]) => indices.map(i => firstPage + i).join('、')
  const parts = pages.map(p => p.text.trim())
  const temporary = new Set<number>()
  if (stale.length) {
    const choice = await Dialog.actionSheet({
      title: '校对后图片已更改',
      message: `第 ${numbers(stale)} 页的校对稿可能含已裁掉或擦除的内容。本次选择不会覆盖校对稿。`,
      actions: [{ label: '按当前图片重新识别并复制' }, { label: '仍用校对稿复制' }]
    })
    if (choice !== 0 && choice !== 1) return
    if (choice === 0) for (const i of stale) temporary.add(i)
  }
  let pending = pages.flatMap((p, i) => temporary.has(i) || (onRecognized && p.status === 'pending') ? [i] : [])
  const empty = new Set(pages.flatMap((p, i) => onRecognized && p.status === 'empty' ? [i] : []))
  while (pending.length || empty.size) {
    const failed: number[] = []
    for (const i of pending) {
      // A failed temporary read must never fall back to the old corrected text.
      parts[i] = ''
      empty.delete(i)
      let result: Page
      try { result = await recognize(pages[i]) } catch { failed.push(i); continue }
      parts[i] = result.text
      if (!result.text) empty.add(i)
      if (!temporary.has(i)) onRecognized?.(result, i)
    }
    if (!failed.length && !empty.size) break
    const canSkip = parts.some(Boolean)
    const choice = await Dialog.actionSheet({
      title: failed.length ? '部分页面识别失败' : '部分页面未识别到文字',
      message: [
        failed.length ? `第 ${numbers(failed)} 页识别失败。` : '',
        empty.size ? `第 ${numbers([...empty])} 页没有识别结果，请核对是否为空白页。` : ''
      ].filter(Boolean).join('\n'),
      actions: [{ label: '重新识别这些页' }, ...(canSkip ? [{ label: '跳过这些页并复制' }] : [])]
    })
    if (choice === 1 && canSkip) break
    if (choice !== 0) return
    pending = [...failed, ...empty].sort((a, b) => a - b)
  }
  if (!parts.some(Boolean)) throw new Error('没有可复制的文字。')
  await Pasteboard.setString(parts.filter(Boolean).join('\n\n'))
}

type TextLayer = (index: number) => Promise<PDFLine[]>

// Derive the hidden layer from the final image only. A draft can contain erased text.
export async function searchableLayer(pages: Page[], progress: (page: number) => void, cancelled: () => boolean): Promise<TextLayer | null> {
  const lines: PDFLine[][] = [], empty: number[] = []
  for (const [i, page] of pages.entries()) {
    if (cancelled()) return null
    progress(i + 1)
    let result
    try { result = await readPage(page, true) } catch {
      if (cancelled()) return null
      throw new Error(`第 ${i + 1} 页识别失败，未导出。请重试或选择「图片 PDF」。`)
    }
    if (cancelled()) return null
    const candidates = (result.candidates ?? []).filter(c => c.content.trim())
    if ((result.text.trim() && !candidates.length) || candidates.some(c => !validBox(c.boundingBox))) {
      throw new Error(`第 ${i + 1} 页缺少有效的文字位置，未导出。请更新 Scripting 或选择「图片 PDF」。`)
    }
    lines.push(candidates.map(c => ({ text: c.content.trim(), ...flip(c.boundingBox) })))
    if (!candidates.length) empty.push(i + 1)
  }
  if (empty.length === pages.length) throw new Error('没有识别到可搜索的文字，请选择「图片 PDF」。')
  if (empty.length && !await Dialog.confirm({
    title: '部分页面没有识别到文字', message: `第 ${empty.join('、')} 页将只保留图片，其他页可搜索。`,
    confirmLabel: '继续导出', cancelLabel: '取消'
  })) return null
  return async i => lines[i]
}

export async function makePDF(pages: Page[], layer?: TextLayer) {
  const data = await imagePDF(pages.length, async i => pages[i].result, i => displayTurns(pages[i]), layer)
  if (PDFDocument.fromData(data)?.pageCount !== pages.length) throw new Error('PDF 页数检查失败，未导出。')
  return data
}

export async function exportPDF(pages: Page[], mode: 'save' | 'share', layer?: TextLayer) {
  const date = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const name = `扫描-${date.getFullYear()}${two(date.getMonth()+1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.pdf`
  if (mode === 'save') {
    const data = await makePDF(pages, layer)
    await DocumentPicker.exportFiles({ files: [{ name, data }] })
    return
  }
  const folder = `${FileManager.temporaryDirectory}/PaperScan-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const path = `${folder}/${name}`
  await FileManager.createDirectory(folder)
  try {
    if (typeof FileManager.appendData === 'function') {
      let first = true
      const expected = await writeImagePDF(pages.length, async i => pages[i].result, async chunk => {
        if (first) await FileManager.writeAsData(path, chunk)
        else await FileManager.appendData(path, chunk)
        first = false
      }, i => displayTurns(pages[i]), layer)
      if ((await FileManager.stat(path)).size !== expected) throw new Error('分享文件不完整，未导出。')
    } else {
      await FileManager.writeAsData(path, await makePDF(pages, layer))
    }
    if (PDFDocument.fromFilePath(path)?.pageCount !== pages.length) {
      throw new Error('无法生成分享文件，请尝试保存到「文件」。')
    }
    if (typeof DocumentInteraction !== 'undefined' && typeof DocumentInteraction.optionsMenu === 'function') {
      await DocumentInteraction.optionsMenu(path)
    } else {
      await QuickLook.previewURLs([path])
    }
    return ''
  } finally {
    await FileManager.remove(folder)
  }
}
