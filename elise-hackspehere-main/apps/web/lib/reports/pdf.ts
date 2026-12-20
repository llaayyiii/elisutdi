// A report as a text PDF without a PDF library: A4 (landscape when the table is wide), Helvetica from the PDF
// standard fonts (WinAnsi), a title block with the filters, the generation time and the data source, a table whose
// header repeats on every page, and "Page i of n" with the source note in every footer, all in the report's language.
// Text stays selectable and searchable. Pure and browser-safe.
import { type Column, displayValue, humanWib, type Report, type ReportI18n } from './report.ts'

// Helvetica and Helvetica-Bold advance widths (1/1000 em) for ASCII 32–126, from the standard AFM files.
// biome-ignore format: one row of widths per 16 characters is easier to check against the AFM tables
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
// biome-ignore format: as above
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]
/** WinAnsi codes 0x80–0x9F by Unicode character, with their (regular) widths. */
const WIN: Record<string, [number, number]> = {
  '€': [0x80, 556],
  '‚': [0x82, 222],
  '„': [0x84, 333],
  '…': [0x85, 1000],
  '•': [0x95, 350],
  '‘': [0x91, 222],
  '’': [0x92, 222],
  '“': [0x93, 333],
  '”': [0x94, 333],
  '–': [0x96, 556],
  '—': [0x97, 1000],
  '™': [0x99, 1000],
}
const LATIN1_WIDTH: Record<number, number> = { 160: 278, 183: 278, 215: 584, 176: 400, 169: 737 }

/** The text in WinAnsi (one char per byte, as a latin1 string); anything outside it becomes "?". */
export function winAnsi(text: string): string {
  let out = ''
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0) ?? 63
    if (ch === ' ' || ch === ' ' || ch === ' ') out += ' '
    else if (code >= 32 && code <= 126) out += ch
    else if (WIN[ch]) out += String.fromCharCode(WIN[ch][0])
    else if (code >= 0xa1 && code <= 0xff) out += ch
    else if (ch === '\t') out += ' '
    else out += '?'
  }
  return out
}

/** Width of `text` in points at `size`. */
export function textWidth(text: string, size: number, bold = false) {
  const table = bold ? BOLD : REGULAR
  let units = 0
  for (const ch of winAnsi(text)) {
    const c = ch.charCodeAt(0)
    if (c >= 32 && c <= 126) units += table[c - 32] ?? 556
    else {
      const win = Object.values(WIN).find(([code]) => code === c)
      units += win ? win[1] : (LATIN1_WIDTH[c] ?? 556)
    }
  }
  return (units * size) / 1000
}

/** Lines of at most `width` points; a word longer than a line is cut. */
export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (textWidth(next, size, bold) <= width) {
        line = next
        continue
      }
      if (line) lines.push(line)
      let w = word
      while (textWidth(w, size, bold) > width && w.length > 1) {
        let cut = w.length - 1
        while (cut > 1 && textWidth(w.slice(0, cut), size, bold) > width) cut--
        lines.push(w.slice(0, cut))
        w = w.slice(cut)
      }
      line = w
    }
    lines.push(line)
  }
  return lines
}

/** At most `max` lines, the last ending in "…" when text was left out. */
function clip(lines: string[], max: number, width: number, size: number, bold = false) {
  if (lines.length <= max) return lines
  const kept = lines.slice(0, max)
  let last = `${kept[max - 1]}…`
  while (textWidth(last, size, bold) > width && last.length > 1) last = `${last.slice(0, -2)}…`
  kept[max - 1] = last
  return kept
}

const esc = (s: string) => winAnsi(s).replace(/[\\()]/g, m => `\\${m}`)

const A4 = { w: 595.28, h: 841.89 }
const MARGIN = 36
const ROW_SIZE = 8
const ROW_LEAD = 10
const CELL_PAD = 3
const MAX_CELL_LINES = 4
const INK = '0.08 0.08 0.08'
const MUTED = '0.37 0.37 0.36'
const COBALT = '0.024 0.278 0.702'
const RULE = '0.83 0.83 0.81'
const HEAD_FILL = '0.93 0.93 0.92'

type Page = string[]

/** PDF bytes of the report in the language of `i18n`. `landscape` defaults to true for tables with more than six columns. */
export function reportPdf(report: Report, i18n: ReportI18n, opts: { landscape?: boolean } = {}): Uint8Array {
  const { t, f } = i18n
  const landscape = opts.landscape ?? report.columns.length > 6
  const W = landscape ? A4.h : A4.w
  const H = landscape ? A4.w : A4.h
  const inner = W - 2 * MARGIN
  const bottom = MARGIN + 30 // footer space
  const pages: Page[] = []
  let page: Page = []
  let y = H - MARGIN

  const text = (x: number, yy: number, s: string, size: number, opt: { bold?: boolean; color?: string; right?: boolean } = {}) => {
    const xx = opt.right ? x - textWidth(s, size, opt.bold) : x
    page.push(`BT /${opt.bold ? 'F2' : 'F1'} ${size} Tf ${opt.color ?? INK} rg ${xx.toFixed(2)} ${yy.toFixed(2)} Td (${esc(s)}) Tj ET`)
  }
  const line = (x1: number, y1: number, x2: number, y2: number, color = RULE, w = 0.5) =>
    page.push(`${color} RG ${w} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`)
  const fill = (x: number, yy: number, w: number, h: number, color: string) =>
    page.push(`${color} rg ${x.toFixed(2)} ${yy.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`)
  const newPage = () => {
    pages.push(page)
    page = []
    y = H - MARGIN
  }

  // ---- title block (first page) ----
  page.push(`${COBALT} rg ${MARGIN} ${(H - MARGIN + 6).toFixed(2)} ${inner.toFixed(2)} 3 re f`)
  y -= 14
  text(MARGIN, y, 'ELISE', 8, { bold: true, color: COBALT })
  text(W - MARGIN, y, t('documents.report.generated', { time: humanWib(report.generatedAt, i18n) }), 8, { color: MUTED, right: true })
  y -= 22
  for (const l of wrapText(report.title, inner, 16, true)) {
    text(MARGIN, y, l, 16, { bold: true })
    y -= 19
  }
  if (report.subtitle) {
    text(MARGIN, y, report.subtitle, 10, { color: MUTED })
    y -= 16
  }
  const meta: [string, string][] = [
    [t('documents.report.filter'), report.filters.map(([k, v]) => `${k}: ${v}`).join(' · ') || t('documents.report.all')],
    [t('documents.report.generatedAt'), humanWib(report.generatedAt, i18n)],
    [t('documents.report.source'), report.source],
  ]
  for (const [k, v] of meta) {
    const lines = wrapText(v, inner - 80, 8.5)
    text(MARGIN, y, k, 8.5, { bold: true, color: MUTED })
    for (const l of lines) {
      text(MARGIN + 80, y, l, 8.5)
      y -= 11
    }
    y -= 2
  }
  if (report.summary?.length) {
    y -= 6
    const cell = inner / Math.min(report.summary.length, landscape ? 6 : 4)
    report.summary.forEach(([k, v], i) => {
      const perRow = Math.round(inner / cell)
      const col = i % perRow
      if (i > 0 && col === 0) y -= 34
      const x = MARGIN + col * cell
      fill(x, y - 22, cell - 6, 32, HEAD_FILL)
      text(x + 6, y, clip(wrapText(k, cell - 18, 7.5), 1, cell - 18, 7.5)[0] ?? '', 7.5, { color: MUTED })
      text(x + 6, y - 15, clip(wrapText(v, cell - 18, 11, true), 1, cell - 18, 11, true)[0] ?? '', 11, { bold: true })
    })
    y -= 40
  }
  y -= 6

  // ---- table ----
  const total = report.columns.reduce((n, c) => n + (c.width ?? 1), 0)
  const widths = report.columns.map(c => (inner * (c.width ?? 1)) / total)
  const xs = widths.map((_, i) => MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0))
  const right = (c: Column) => c.kind === 'int' || c.kind === 'rupiah'
  const headLines = report.columns.map((c, i) =>
    clip(wrapText(c.label, widths[i]! - 2 * CELL_PAD, ROW_SIZE, true), 2, widths[i]!, ROW_SIZE, true),
  )
  const headH = Math.max(...headLines.map(l => l.length)) * ROW_LEAD + 2 * CELL_PAD

  const header = () => {
    fill(MARGIN, y - headH, inner, headH, HEAD_FILL)
    report.columns.forEach((c, i) => {
      headLines[i]!.forEach((l, j) => {
        const yy = y - CELL_PAD - ROW_SIZE - j * ROW_LEAD + 1
        if (right(c)) text(xs[i]! + widths[i]! - CELL_PAD, yy, l, ROW_SIZE, { bold: true, right: true })
        else text(xs[i]! + CELL_PAD, yy, l, ROW_SIZE, { bold: true })
      })
    })
    y -= headH
    line(MARGIN, y, MARGIN + inner, y, INK, 0.8)
  }

  if (report.rows.length === 0) {
    header()
    y -= 16
    text(MARGIN + CELL_PAD, y, report.empty ?? t('documents.report.empty'), 9, { color: MUTED })
    y -= 8
  } else {
    header()
    for (const row of report.rows) {
      const cells = report.columns.map((c, i) =>
        clip(
          wrapText(displayValue(row[c.key] ?? null, c.kind ?? 'text', f), widths[i]! - 2 * CELL_PAD, ROW_SIZE),
          MAX_CELL_LINES,
          widths[i]! - 2 * CELL_PAD,
          ROW_SIZE,
        ),
      )
      const h = Math.max(...cells.map(l => l.length)) * ROW_LEAD + 2 * CELL_PAD
      if (y - h < bottom) {
        newPage()
        header()
      }
      report.columns.forEach((c, i) => {
        cells[i]!.forEach((l, j) => {
          const yy = y - CELL_PAD - ROW_SIZE - j * ROW_LEAD + 1
          if (right(c)) text(xs[i]! + widths[i]! - CELL_PAD, yy, l, ROW_SIZE, { right: true })
          else text(xs[i]! + CELL_PAD, yy, l, ROW_SIZE)
        })
      })
      y -= h
      line(MARGIN, y, MARGIN + inner, y)
    }
  }

  // ---- notes ----
  for (const note of report.notes ?? []) {
    const lines = wrapText(note, inner, 8)
    if (y - 10 - lines.length * 10 < bottom) newPage()
    y -= 6
    for (const l of lines) {
      y -= 10
      text(MARGIN, y, l, 8, { color: MUTED })
    }
  }
  pages.push(page)

  // ---- footers, now that the page count is known ----
  const n = pages.length
  const foot = clip(wrapText(`${report.title} · ${report.source}`, inner - 90, 7), 1, inner - 90, 7)[0] ?? ''
  pages.forEach((p, i) => {
    page = p
    line(MARGIN, MARGIN + 14, MARGIN + inner, MARGIN + 14)
    text(MARGIN, MARGIN + 4, foot, 7, { color: MUTED })
    text(W - MARGIN, MARGIN + 4, t('documents.report.page', { page: i + 1, pages: n }), 7, { color: MUTED, right: true })
  })

  return assemble(pages, W, H)
}

function assemble(pages: Page[], W: number, H: number): Uint8Array {
  const parts: string[] = []
  const offsets: number[] = []
  let length = 0
  const push = (s: string) => {
    parts.push(s)
    length += s.length // every char is one latin1 byte
  }
  const object = (n: number, body: string) => {
    offsets[n] = length
    push(`${n} 0 obj\n${body}\nendobj\n`)
  }
  // 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 info, then per page: page, contents
  const pageIds = pages.map((_, i) => 6 + i * 2)
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  object(5, '<< /Producer (ELISE) /Creator (ELISE portal) >>')
  pages.forEach((ops, i) => {
    const id = pageIds[i] as number
    const content = ops.join('\n')
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id + 1} 0 R >>`,
    )
    object(id + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  const count = 6 + pages.length * 2
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let n = 1; n < count; n++) push(`${String(offsets[n] ?? 0).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(length)
  let at = 0
  for (const s of parts) for (let i = 0; i < s.length; i++) out[at++] = s.charCodeAt(i) & 0xff
  return out
}
