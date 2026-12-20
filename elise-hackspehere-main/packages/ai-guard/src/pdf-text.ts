// The text layer of a simple PDF, without a PDF library: content streams (raw or FlateDecode) and their string
// operators (Tj, TJ, ', "). Enough for generated documents such as an SK typed in a word processor; a scan has no text
// layer and returns ''. Used so a document can be checked as text (with NIK-like numbers removed) instead of sending
// the file itself, and for providers that read no PDFs.
import { inflateSync } from 'node:zlib'

function unescapePdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(Number.parseInt(c, 8))
    return ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' } as Record<string, string>)[c] ?? ''
  })
}

/** Strings drawn by one content stream, one line per text-positioning step. */
function textOfContent(content: string): string {
  const out: string[] = []
  let line = ''
  const flush = () => {
    if (line.trim()) out.push(line.trim())
    line = ''
  }
  // tokens: literal strings, TJ arrays, and the operators that move to a new line
  const re = /\((?:\\.|[^\\)])*\)\s*(?:Tj|'|")|\[((?:\\.|[^\]])*)\]\s*TJ|(?<![\w*])(?:T\*|Td|TD|Tm|ET)(?![\w*])/g
  for (const m of content.matchAll(re)) {
    const tok = m[0]
    if (tok.endsWith('TJ')) {
      const parts = [...(m[1] ?? '').matchAll(/\((?:\\.|[^\\)])*\)/g)].map(p => unescapePdf(p[0].slice(1, -1)))
      line += parts.join('')
    } else if (tok.startsWith('(')) {
      const end = tok.lastIndexOf(')')
      if (tok.endsWith("'") || tok.endsWith('"')) flush()
      line += unescapePdf(tok.slice(1, end))
    } else flush()
  }
  flush()
  return out.join('\n')
}

export function pdfText(bytes: Uint8Array, maxChars = 20_000): string {
  const buf = Buffer.from(bytes)
  const latin = buf.toString('latin1')
  const texts: string[] = []
  for (const m of latin.matchAll(/<<((?:(?!>>\s*stream|\bobj\b)[\s\S]){0,2000})>>\s*stream\r?\n/g)) {
    const dict = m[1] ?? ''
    const start = (m.index ?? 0) + m[0].length
    const end = latin.indexOf('endstream', start)
    if (end < 0) continue
    let data = buf.subarray(start, end)
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = inflateSync(data)
      } catch {
        continue
      }
    } else if (/\/Filter/.test(dict)) continue // images and other encodings carry no text we can read
    const t = textOfContent(data.toString('latin1'))
    if (t) texts.push(t)
    if (texts.join('\n').length > maxChars) break
  }
  return texts.join('\n').slice(0, maxChars)
}

/** True when `text` has enough letters to be a real text layer. */
export const hasTextLayer = (text: string) => (text.match(/[A-Za-z]/g) ?? []).length >= 20
