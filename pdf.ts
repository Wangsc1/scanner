function jpegInfo(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (at: number) => view.getUint16(at, false)
  let orientation = 1
  if (bytes.length < 4 || word(0) !== 0xffd8 || word(bytes.length - 2) !== 0xffd9) return null
  for (let i = 2; i + 4 < bytes.length;) {
    if (bytes[i++] !== 0xff) break
    while (bytes[i] === 0xff) i++
    const marker = bytes[i++]
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break
    const length = word(i), end = i + length
    if (length < 2 || end > bytes.length) break
    if (marker === 0xe1 && length >= 16 && view.getUint32(i + 2) === 0x45786966) {
      const base = i + 8, little = word(base) === 0x4949
      const dir = base + view.getUint32(base + 4, little)
      if (dir >= base + 8 && dir + 2 <= end) {
        const count = view.getUint16(dir, little)
        for (let j = dir + 2; j + 12 <= end && j < dir + 2 + count * 12; j += 12) {
          if (view.getUint16(j, little) === 0x0112) orientation = view.getUint16(j + 8, little)
        }
      }
    }
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      const height = word(i + 3), width = word(i + 5), channels = bytes[i + 7]
      if (!width || !height || bytes[i + 2] !== 8 || ![1, 3].includes(channels)) return null
      return { width, height, orientation, space: channels === 1 ? 'DeviceGray' : 'DeviceRGB' }
    }
    i = end
  }
  return null
}

// PDF image streams use the encoded dimensions, not UIImage's orientation-adjusted size.
function placement(width: number, height: number, orientation: number) {
  const swap = orientation >= 5 && orientation <= 8
  const imageWidth = swap ? height : width, imageHeight = swap ? width : height
  const landscape = imageWidth > imageHeight
  const pageWidth = (landscape ? 297 : 210) * 72 / 25.4
  const pageHeight = (landscape ? 210 : 297) * 72 / 25.4
  const scale = Math.min(pageWidth / imageWidth, pageHeight / imageHeight)
  const w = imageWidth * scale, h = imageHeight * scale
  const transforms = [
    [w, 0, 0, h, 0, 0], [-w, 0, 0, h, w, 0], [-w, 0, 0, -h, w, h], [w, 0, 0, -h, 0, h],
    [0, -h, -w, 0, w, h], [0, -h, w, 0, 0, h], [0, h, w, 0, 0, 0], [0, h, -w, 0, w, 0]
  ]
  const matrix = transforms[orientation - 1] ?? transforms[0]
  matrix[4] += (pageWidth - w) / 2
  matrix[5] += (pageHeight - h) / 2
  return {
    pageWidth: pageWidth.toFixed(5), pageHeight: pageHeight.toFixed(5),
    matrix: matrix.map(v => v.toFixed(5)).join(' ')
  }
}

export async function imagePDF(count: number, getImage: (index: number) => Promise<Data>): Promise<Data> {
  if (!count) throw new Error('请先添加照片。')
  const pieces: (string | Uint8Array)[] = [], offsets = [0]
  let size = 0
  function append(piece: string | Uint8Array) {
    pieces.push(piece)
    size += piece.length
  }
  function object(id: number, value: string) {
    offsets[id] = size
    append(`${id} 0 obj\n${value}\n`)
  }
  append('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>\nendobj')
  const kids = Array.from({ length: count }, (_, i) => `${3 + 3 * i} 0 R`)
  object(2, `<< /Type /Pages /Count ${count} /Kids [${kids.join(' ')}] >>\nendobj`)
  for (let i = 0; i < count; i++) {
    const source = await getImage(i)
    const bytes = typeof source.toUint8Array === 'function' ? source.toUint8Array() : new Uint8Array(source.toArrayBuffer())
    const info = bytes && jpegInfo(bytes)
    if (!info || !bytes) throw new Error(`第 ${i + 1} 页图像不完整，未导出。`)
    const id = 3 + 3 * i
    const { pageWidth, pageHeight, matrix } = placement(info.width, info.height, info.orientation)
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Photo ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>\nendobj`)
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /${info.space} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream`)
    append(bytes)
    append('\nendstream\nendobj\n')
    const content = `q\n${matrix} cm\n/Photo Do\nQ\n`
    object(id + 2, `<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj`)
  }
  const start = size
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
  for (const n of offsets.slice(1)) append(`${String(n).padStart(10, '0')} 00000 n \n`)
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  const output = new Uint8Array(size)
  let position = 0
  for (const part of pieces) {
    if (typeof part === 'string') {
      for (let i = 0; i < part.length; i++) output[position++] = part.charCodeAt(i)
    } else {
      output.set(part, position)
      position += part.length
    }
  }
  const data = typeof Data.fromUint8Array === 'function' ? Data.fromUint8Array(output) : Data.fromArrayBuffer(output.buffer)
  if (!data) throw new Error('无法生成 PDF。')
  return data
}
