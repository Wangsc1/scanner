import type { Edits } from './editor'

let nextID = 0

export type Page = {
  id: string
  original: Data
  edits?: Edits
  jpeg: Data
  preview: UIImage
  text: string
  status: 'ok' | 'empty' | 'failed' | 'edited'
}

export function picture(page: Page) {
  const image = UIImage.fromData(page.jpeg)
  if (!image) throw new Error('无法读取这一页，请重新添加照片。')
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

export async function scan(image: UIImage): Promise<Page> {
  // Retain compressed pages and small previews instead of full camera frames.
  const size = Math.max(image.width, image.height) * image.scale
  const normalized = size > 2400 || image.imageOrientation !== 'up'
    ? image.preparingThumbnail({ width: Math.min(size, 2400), height: Math.min(size, 2400) })
    : image
  const jpeg = (normalized ?? image).toJPEGData(0.9)
  const preview = (normalized ?? image).preparingThumbnail({ width: 540, height: 540 })
  if (!jpeg || !preview) throw new Error('无法转换照片，请换一张试试。')
  const page: Page = { id: String(++nextID), original: jpeg, jpeg, preview, text: '', status: 'failed' }
  try { return await recognize(page) } catch { return page }
}

export async function applyEdit(page: Page, jpeg: Data, edits?: Edits): Promise<Page> {
  const preview = UIImage.fromData(jpeg)?.preparingThumbnail({ width: 540, height: 540 })
  if (!preview) throw new Error('处理后的图片无效，已保留原页面。')
  const next = { ...page, jpeg, edits, preview }
  if (page.status === 'edited') return next
  try {
    const result = await recognize(next)
    if (result.text || !page.text) return result
  } catch { /* The image remains usable even if OCR is unavailable. */ }
  return { ...next, status: 'failed' }
}

export async function copyText(pages: Page[]) {
  const missing: number[] = []
  const parts: string[] = []
  pages.forEach((p, i) => {
    if (p.text.trim()) parts.push(p.text.trim())
    else missing.push(i + 1)
  })
  if (!parts.length) throw new Error('没有可复制的文字。请重新识别或手动输入。')
  if (missing.length && !await Dialog.confirm({
    title: '部分页面没有文字', message: `第 ${missing.join('、')} 页为空。只复制其余 ${parts.length} 页？`,
    confirmLabel: '继续复制', cancelLabel: '返回检查'
  })) return ''
  await Pasteboard.setString(parts.join('\n\n'))
  return `已复制 ${parts.length} 页文字`
}

export async function makePDF(pages: Page[], progress: (message: string) => void) {
  if (!pages.length) throw new Error('请先添加照片。')
  let doc: PDFDocument | null = null
  for (let i = 0; i < pages.length; i++) {
    progress(`正在生成 PDF · ${i + 1}/${pages.length}`)
    const page = PDFPage.fromImage(picture(pages[i]))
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

export async function exportPDF(pages: Page[], mode: 'save' | 'share', progress: (message: string) => void) {
  const pdf = await makePDF(pages, progress)
  const date = new Date()
  const two = (n: number) => String(n).padStart(2, '0')
  const name = `扫描-${date.getFullYear()}${two(date.getMonth()+1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.pdf`
  if (mode === 'save') {
    const data = await pdf.data
    if (!data || PDFDocument.fromData(data)?.pageCount !== pages.length) throw new Error('PDF 检查失败，请分批导出。')
    const paths = await DocumentPicker.exportFiles({ files: [{ name, data }] })
    return paths.length ? `已保存 ${pages.length} 页 PDF` : '已取消保存'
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
