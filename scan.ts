import type { Edits } from './editor'
import { renderImages } from './editor'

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

export async function picture(page: Page) {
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
  const image = source && UIImage.fromData(source)
  if (!image) {
    if (edits) fullImages.delete(edits)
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
  const comparison = before ? UIImage.fromData(before) ?? undefined : undefined
  const next = { ...page, edits, preview, comparison }
  return page.status === 'edited' ? next : { ...next, text: '', status: 'pending' }
}

export async function copyText(pages: Page[]) {
  const parts = pages.map(p => p.text.trim()).filter(Boolean)
  if (!parts.length) throw new Error('没有可复制的文字。')
  await Pasteboard.setString(parts.join('\n\n'))
}

export async function makePDF(pages: Page[]) {
  if (!pages.length) throw new Error('请先添加照片。')
  let doc: PDFDocument | null = null
  for (let i = 0; i < pages.length; i++) {
    const page = PDFPage.fromImage(await picture(pages[i]))
    if (!page) throw new Error(`第 ${i + 1} 页转换失败，未导出。`)
    if (doc === null) {
      const first = await page.data
      doc = first && PDFDocument.fromData(first)
    } else {
      doc.insertPageAt(page, i)
    }
    if (!doc || doc.pageCount !== i + 1) throw new Error(`无法写入第 ${i + 1} 页，未导出。`)
  }
  if (!doc) throw new Error('未生成 PDF。')
  return doc
}

export async function exportPDF(pages: Page[], mode: 'save' | 'share') {
  const pdf = await makePDF(pages)
  const date = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const name = `扫描-${date.getFullYear()}${two(date.getMonth()+1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.pdf`
  if (mode === 'save') {
    const data = await pdf.data
    if (!data || PDFDocument.fromData(data)?.pageCount !== pages.length) throw new Error('PDF 检查失败，请分批导出。')
    await DocumentPicker.exportFiles({ files: [{ name, data }] })
    return
  }
  const folder = `${FileManager.temporaryDirectory}/PaperScan-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const path = `${folder}/${name}`
  await FileManager.createDirectory(folder)
  try {
    if (!await pdf.write(path, { saveImagesAsJPEG: true }) || PDFDocument.fromFilePath(path)?.pageCount !== pages.length) {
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
