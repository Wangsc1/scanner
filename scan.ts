import { modified, renderImages, type Edits } from './editor'
import { imagePDF, writeImagePDF } from './pdf'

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

export function rotatePage(page: Page): Page {
  const base = page.rotationBase ?? page.edits ?? modified(undefined, 'color')
  const nextTurn = modified(page.edits, 'rotate')
  const edits = nextTurn.turns === base.turns ? base : nextTurn
  const rotationBase = edits === base ? undefined : base
  const compareOriginal = edits.mode === 'color' && !edits.strokes?.length
  const comparison = compareOriginal ? (edits.turns || edits.crop === 'auto' || edits.crop === 'manual' ? page.original : undefined) : page.comparison
  const next = { ...page, edits, rotationBase, comparison }
  if (page.status === 'edited') return { ...next, staleText: true }
  return { ...next, text: '', status: 'pending' }
}

export async function recognize(page: Page): Promise<Page> {
  let image = picture(page)
  const turns = displayTurns(page)
  if (turns) {
    const rotated = (image as UIImage & { rotated?: (degrees: number) => UIImage | null }).rotated?.(turns * 90)
    image = rotated ?? decode((await renderImages(page.original, page.edits!))[0])
  }
  const result = await Vision.recognizeText(image, {
    recognitionLevel: 'accurate', recognitionLanguages: ['zh-Hans', 'en'],
    usesLanguageCorrection: true, minimumTextHeight: 0.008
  })
  const text = result.text.trim()
  return { ...page, text, staleText: false, status: text ? 'ok' : 'empty' }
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
  if (page.status === 'edited') return { ...next, staleText: page.staleText || page.result !== jpeg }
  return { ...next, text: '', status: 'pending' }
}

export async function copyText(pages: Page[], firstPage = 1) {
  const stale = pages.flatMap((p, i) => p.staleText && p.text.trim() ? [firstPage + i] : [])
  let source = pages
  if (stale.length) {
    const choice = await Dialog.actionSheet({
      title: '校对后图片已更改',
      message: `第 ${stale.join('、')} 页的校对稿可能含已裁掉或擦除的内容。本次选择不会覆盖校对稿。`,
      actions: [{ label: '按当前图片重新识别并复制' }, { label: '仍用校对稿复制' }]
    })
    if (choice !== 0 && choice !== 1) return
    if (choice === 0) {
      source = pages.slice()
      for (const number of stale) {
        const i = number - firstPage
        source[i] = await recognize(pages[i])
        if (!source[i].text) throw new Error(`第 ${number} 页未识别到文字，未复制。`)
      }
    }
  }
  const parts = source.map(p => p.text.trim()).filter(Boolean)
  if (!parts.length) throw new Error('没有可复制的文字。')
  await Pasteboard.setString(parts.join('\n\n'))
}

export async function makePDF(pages: Page[]) {
  const data = await imagePDF(pages.length, async i => pages[i].result, i => displayTurns(pages[i]))
  if (PDFDocument.fromData(data)?.pageCount !== pages.length) throw new Error('PDF 页数检查失败，未导出。')
  return data
}

export async function exportPDF(pages: Page[], mode: 'save' | 'share') {
  const date = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const name = `扫描-${date.getFullYear()}${two(date.getMonth()+1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.pdf`
  if (mode === 'save') {
    const data = await makePDF(pages)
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
      }, i => displayTurns(pages[i]))
      if ((await FileManager.stat(path)).size !== expected) throw new Error('分享文件不完整，未导出。')
    } else {
      await FileManager.writeAsData(path, await makePDF(pages))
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
