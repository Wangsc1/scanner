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
  const left = (pageWidth - w) / 2, bottom = (pageHeight - h) / 2
  matrix[4] += left
  matrix[5] += bottom
  return {
    left, bottom, w, h,
    pageWidth: pageWidth.toFixed(5), pageHeight: pageHeight.toFixed(5),
    matrix: matrix.map(v => v.toFixed(5)).join(' ')
  }
}

type ImageSource = (index: number) => Promise<Data>
type PageTurns = (index: number) => number
// Relative to the displayed image (after EXIF and page turns), top left = (0, 0).
export type PDFLine = { text: string, x: number, y: number, width: number, height: number }
type LineSource = (index: number) => Promise<PDFLine[]>

// Compose a clockwise display turn with the JPEG orientation, including mirrored EXIF.
function turnedOrientation(orientation: number, turns: number) {
  const clockwise = [0, 6, 7, 8, 5, 2, 3, 4, 1]
  let value = orientation >= 1 && orientation <= 8 ? orientation : 1
  for (let i = 0; i < turns; i++) value = clockwise[value]
  return value
}

function stream(content: string) {
  return `<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj`
}

function hex(n: number, digits = 2) {
  return n.toString(16).toUpperCase().padStart(digits, '0')
}

// CMap destinations are UTF-16BE, including both code units for non-BMP glyphs.
function toUnicode(chars: string[]) {
  let map = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    '/CMapName /OCR-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n'
  for (let i = 0; i < chars.length; i += 100) {
    const end = Math.min(i + 100, chars.length)
    map += `${end - i} beginbfchar\n`
    for (let j = i; j < end; j++) {
      const c = chars[j]
      const unicode = hex(c.charCodeAt(0), 4) + (c.length === 2 ? hex(c.charCodeAt(1), 4) : '')
      map += `<${hex(j + 1)}> <${unicode}>\n`
    }
    map += 'endbfchar\n'
  }
  return map + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n'
}

// Widths in thousandths of the line height, before fitting the entire line.
function advance(c: string) {
  return c === ' ' ? 125 : c.charCodeAt(0) < 256 ? 250 : 500
}

function textLayer(lines: PDFLine[], box: ReturnType<typeof placement>, add: (value: string) => number) {
  const codes = new Map<string, number>()
  let content = ''
  for (const { text, x, y, width, height } of lines) {
    const line = text.replace(/[\x00-\x1f]/g, ' ')
    if (!line.trim() || ![x, y, width, height].every(Number.isFinite)) continue
    const x0 = Math.max(0, x), y0 = Math.max(0, y)
    const w = (Math.min(1, x + width) - x0) * box.w, h = (Math.min(1, y + height) - y0) * box.h
    if (w < 0.00001 || h < 0.00001) continue
    // The box is already upright. Only flip the Y axis and account for the font ascent.
    const left = box.left + x0 * box.w, baseline = box.bottom + (1 - y0) * box.h - 0.8 * h
    let units = 0, font = -1, show = ''
    // Type 3 codes are one byte. Switch subsets without moving the text cursor.
    for (const c of Array.from(line)) {
      let code = codes.get(c)
      if (code === undefined) {
        code = codes.size
        codes.set(c, code)
      }
      const subset = Math.floor(code / 255)
      if (subset !== font) {
        if (font !== -1) show += '> Tj\n'
        font = subset
        show += `/F${font} ${h.toFixed(5)} Tf <`
      }
      show += hex(code % 255 + 1)
      units += advance(c)
    }
    const stretch = w * 1000 / (units * h)
    content += `${stretch.toFixed(6)} 0 0 1 ${left.toFixed(5)} ${baseline.toFixed(5)} Tm\n${show}> Tj\n`
  }
  if (!content) return { resources: '', content: '' }

  // Empty Type 3 glyphs define exact selection boxes with no drawing or system fonts.
  // Tr alone cannot hide Type 3 painting, so the glyph programs contain only d1.
  const bbox = '[0 -200 500 800]'
  const descriptor = add(`<< /Type /FontDescriptor /FontName /OCR /Flags 4 /FontBBox ${bbox} /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 800 /StemV 0 >>\nendobj`)
  const glyphs = new Map<number, number>()
  for (const w of [125, 250, 500]) glyphs.set(w, add(stream(`${w} 0 0 -200 ${w} 800 d1\n`)))
  const chars = Array.from(codes.keys())
  let resources = ' /Font <<'
  for (let i = 0; i < chars.length; i += 255) {
    const subset = chars.slice(i, i + 255)
    const unicode = add(stream(toUnicode(subset)))
    const names = ['/.notdef', ...subset.map(c => c.length === 1 ? `/uni${hex(c.charCodeAt(0), 4)}` : `/u${hex(c.codePointAt(0)!)}`)]
    const widths = [500, ...subset.map(advance)]
    const procs = names.map((name, j) => `${name} ${glyphs.get(widths[j])} 0 R`).join(' ')
    const id = add(`<< /Type /Font /Subtype /Type3 /FontBBox ${bbox} /FontMatrix [0.001 0 0 0.001 0 0] ` +
      `/CharProcs << ${procs} >> /Encoding << /Type /Encoding /Differences [0 ${names.join(' ')}] >> ` +
      `/FirstChar 0 /LastChar ${subset.length} /Widths [${widths.join(' ')}] /Resources << >> ` +
      `/FontDescriptor ${descriptor} 0 R /ToUnicode ${unicode} 0 R >>\nendobj`)
    resources += ` /F${i / 255} ${id} 0 R`
  }
  return { resources: resources + ' >>', content: `BT\n3 Tr\n${content}ET\n` }
}

// Stream each JPEG unchanged; keep text and font tables local to the current page.
export async function writeImagePDF(count: number, getImage: ImageSource, write: (chunk: Data) => Promise<void>, turns?: PageTurns, getLines?: LineSource) {
  if (!count) throw new Error('请先添加照片。')
  const offsets = [0]
  let size = 0, pending = ''
  function append(text: string) {
    pending += text
    size += text.length
  }
  async function flush() {
    const bytes = new Uint8Array(pending.length)
    for (let i = 0; i < pending.length; i++) bytes[i] = pending.charCodeAt(i)
    const data = typeof Data.fromUint8Array === 'function' ? Data.fromUint8Array(bytes) : Data.fromArrayBuffer(bytes.buffer)
    if (!data) throw new Error('无法生成 PDF。')
    pending = ''
    await write(data)
  }
  function object(id: number, value: string) {
    offsets[id] = size
    append(`${id} 0 obj\n${value}\n`)
  }
  append('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>\nendobj')
  const kids = Array.from({ length: count }, (_, i) => `${3 + 3 * i} 0 R`)
  object(2, `<< /Type /Pages /Count ${count} /Kids [${kids.join(' ')}] >>\nendobj`)
  let nextId = 3 + 3 * count
  function add(value: string) {
    const id = nextId++
    object(id, value)
    return id
  }
  for (let i = 0; i < count; i++) {
    const source = await getImage(i)
    const bytes = typeof source.toUint8Array === 'function' ? source.toUint8Array() : new Uint8Array(source.toArrayBuffer())
    const info = bytes && jpegInfo(bytes)
    if (!info || !bytes) throw new Error(`第 ${i + 1} 页图像不完整，未导出。`)
    const id = 3 + 3 * i
    const box = placement(info.width, info.height, turnedOrientation(info.orientation, turns?.(i) ?? 0))
    const layer = getLines ? textLayer(await getLines(i), box, add) : undefined
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.pageWidth} ${box.pageHeight}] /Resources << /XObject << /Photo ${id + 1} 0 R >>${layer?.resources ?? ''} >> /Contents ${id + 2} 0 R >>\nendobj`)
    object(id + 1, `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /${info.space} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream`)
    await flush()
    await write(source)
    size += bytes.length
    append('\nendstream\nendobj\n')
    const content = `q\n${box.matrix} cm\n/Photo Do\nQ\n${layer?.content ?? ''}`
    object(id + 2, stream(content))
  }
  const start = size
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
  for (const n of offsets.slice(1)) append(`${String(n).padStart(10, '0')} 00000 n \n`)
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
  await flush()
  return size
}

export async function imagePDF(count: number, getImage: ImageSource, turns?: PageTurns, getLines?: LineSource): Promise<Data> {
  let output: Data | undefined
  await writeImagePDF(count, getImage, async chunk => {
    if (output) output.append(chunk)
    else output = chunk
  }, turns, getLines)
  if (!output) throw new Error('无法生成 PDF。')
  return output
}
