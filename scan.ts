import type { Edits } from './editor'
import { imagePDF } from './pdf'

let nextID = 0

export type Page = {
  id: string
  original: Data
  edits?: Edits
  working: Data
  result: Data
  comparison?: Data
  text: string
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

export async function recognize(page: Page): Promise<Page> {
  const result = await Vision.recognizeText(picture(page), {
    recognitionLevel: 'accurate', recognitionLanguages: ['zh-Hans', 'en'],
    usesLanguageCorrection: true, minimumTextHeight: 0.008
  })
  const text = result.text.trim()
  return { ...page, text, status: text ? 'ok' : 'empty' }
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
  const comparison = before ?? (geometryChanged ? page.original : undefined)
  const next = { ...page, edits, result: jpeg, comparison }
  return page.status === 'edited' ? next : { ...next, text: '', status: 'pending' }
}

export async function copyText(pages: Page[]) {
  const parts = pages.map(p => p.text.trim()).filter(Boolean)
  if (!parts.length) throw new Error('没有可复制的文字。')
  await Pasteboard.setString(parts.join('\n\n'))
}

export async function makePDF(pages: Page[]) {
  const data = await imagePDF(pages.length, async i => pages[i].result)
  if (PDFDocument.fromData(data)?.pageCount !== pages.length) throw new Error('PDF 页数检查失败，未导出。')
  return data
}

export async function exportPDF(pages: Page[], mode: 'save' | 'share') {
  const data = await makePDF(pages)
  const date = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const name = `扫描-${date.getFullYear()}${two(date.getMonth()+1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.pdf`
  if (mode === 'save') {
    await DocumentPicker.exportFiles({ files: [{ name, data }] })
    return
  }
  const folder = `${FileManager.temporaryDirectory}/PaperScan-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const path = `${folder}/${name}`
  await FileManager.createDirectory(folder)
  try {
    await FileManager.writeAsData(path, data)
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
