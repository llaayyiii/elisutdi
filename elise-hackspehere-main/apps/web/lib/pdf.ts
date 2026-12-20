// A minimal PDF writer: one full-bleed JPEG per page. Enough for printing a card or a diploma at its real size without a
// PDF library. Browser-safe, pure.

/** `widthMm`/`heightMm` give this page its own size (a portrait transcript after a landscape diploma). */
export type PdfImage = { jpeg: Uint8Array; width: number; height: number; widthMm?: number; heightMm?: number }

const MM_TO_PT = 72 / 25.4
const pt = (mm: number) => Number((mm * MM_TO_PT).toFixed(2))

/** PDF bytes with one page per image, each `widthMm` × `heightMm` unless the image says otherwise, the image stretched to the whole page. */
export function imagesPdf(images: PdfImage[], widthMm: number, heightMm: number): Uint8Array {
  const enc = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (c: Uint8Array | string) => {
    const b = typeof c === 'string' ? enc.encode(c) : c
    chunks.push(b)
    length += b.length
  }
  const object = (n: number, body: (Uint8Array | string)[]) => {
    offsets[n] = length
    push(`${n} 0 obj\n`)
    for (const b of body) push(b)
    push('\nendobj\n')
  }

  // objects: 1 catalog, 2 pages, then per image: page, image, contents
  const pageIds = images.map((_, i) => 3 + i * 3)
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, ['<< /Type /Catalog /Pages 2 0 R >>'])
  object(2, [`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${images.length} >>`])
  images.forEach((img, i) => {
    const [page, image, contents] = [pageIds[i] as number, (pageIds[i] as number) + 1, (pageIds[i] as number) + 2]
    const w = pt(img.widthMm ?? widthMm)
    const h = pt(img.heightMm ?? heightMm)
    object(page, [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${i} ${image} 0 R >> >> /Contents ${contents} 0 R >>`,
    ])
    object(image, [
      `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`,
      img.jpeg,
      '\nendstream',
    ])
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`
    object(contents, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`])
  })
  const count = 3 + images.length * 3
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n] ?? 0).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
