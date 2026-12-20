import type { Edits } from './editor'
import { renderImages } from './editor'
import { imagePDF } from './pdf'

let nextID = 0

export type Page = {
  id: string
  original: Data
  edits?: Edits
  working: Data
  preview: UIImage
  comparison?: UIImage
  text: string
  status: 'ok' | 'empty' | 'pending' | 'edited'
}

// A new immutable edits object invalidates the full-size cache without invalidating it on OCR or sorting.
const fullImages = new WeakMap<Edits, Promise<Data>>()

async function fullJPEG(page: Page) {
  const edits = page.edits
  let source = page.original
  if (edits) {
    let pending = fullImages.get(edits)
    if (!pending) {
      pending = renderImages(source, edits, 'full').then(images => images[0])
      fullImages.set(edits, pending)
    }
    try { source = await pending } catch (error) {
      fullImages.delete(edits)
      throw error
    }
  }
  if (!source) {
    if (edits) fullImages.delete(edits)
    throw new Error('高清图片生成失败。')
  }
  return source
}

export async function picture(page: Page) {
  const image = UIImage.fromData(await fullJPEG(page))
  if (!image) {
    if (page.edits) fullImages.delete(page.edits)
    throw new Error('无法读取这一页，请重新添加照片。')
  }
  return image
}

export async function recognize(page: Page): Promise<Page> {
  const result = await Vision.recognizeText(await picture(page), {
    recognitionLevel: 'accurate', recognitionLanguages: ['zh-Hans', 'en'],
    usesLanguageCorrection: true, minimumTextHeight: 0.008
  })
  const text = result.text.trim()
  return { ...page, text, status: text ? 'ok' : 'empty' }
}

export function preparePage(image: UIImage): Page {
  // Retain compressed pages and small previews instead of full camera frames.
  const size = Math.max(image.width, image.height) * image.scale
  const normalized = size > 2400 || image.imageOrientation !== 'up'
    ? image.preparingThumbnail({ width: Math.min(size, 2400), height: Math.min(size, 2400) })
    : image
  const jpeg = (normalized ?? image).toJPEGData(0.9)
  const preview = (normalized ?? image).preparingThumbnail({ width: 540, height: 540 })
  if (!jpeg || !preview) throw new Error('无法转换照片，请换一张试试。')
  const working = size > 900 ? (normalized ?? image).preparingThumbnail({ width: 900, height: 900 })?.toJPEGData(0.94) ?? jpeg : jpeg
  return { id: String(++nextID), original: jpeg, working, preview, text: '', status: 'pending' }
}

export function applyEdit(page: Page, jpeg: Data, edits?: Edits, before?: Data): Page {
  const preview = UIImage.fromData(jpeg)?.preparingThumbnail({ width: 540, height: 540 })
  if (!preview) throw new Error('处理后的图片无效，已保留原页面。')
  const geometryChanged = edits && (edits.turns !== 0 || edits.points.some(([x, y], i) =>
    Math.abs(x - (i === 1 || i === 2 ? 1 : 0)) > 1e-6 || Math.abs(y - (i >= 2 ? 1 : 0)) > 1e-6))
  const comparison = before ? UIImage.fromData(before) ?? undefined
    : geometryChanged ? UIImage.fromData(page.working)?.preparingThumbnail({ width: 540, height: 540 }) ?? undefined : undefined
  const next = { ...page, edits, preview, comparison }
  return page.status === 'edited' ? next : { ...next, text: '', status: 'pending' }
}

export async function copyText(pages: Page[]) {
  const parts = pages.map(p => p.text.trim()).filter(Boolean)
  if (!parts.length) throw new Error('没有可复制的文字。')
  await Pasteboard.setString(parts.join('\n\n'))
}

export async function makePDF(pages: Page[]) {
  const data = await imagePDF(pages.length, i => fullJPEG(pages[i]))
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
