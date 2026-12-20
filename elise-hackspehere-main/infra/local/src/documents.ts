// Demo documents: a small but valid one-page PDF built in code (no PDF library), the FILES_KEY each campus-adapter
// encrypts its files with, and the multipart upload the portal would make.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** One A4 page with a title and a few lines of Helvetica text. Deterministic for the same input. */
export function demoPdf(title: string, lines: string[]): Uint8Array {
  const esc = (s: string) => s.replace(/[\\()]/g, m => `\\${m}`).replace(/[^\x20-\x7e]/g, '?')
  const text = [
    'BT /F1 16 Tf 56 780 Td',
    `(${esc(title)}) Tj`,
    '/F1 11 Tf 0 -28 Td 15 TL',
    ...lines.map(l => `(${esc(l)}) Tj T*`),
    'ET',
  ].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

/**
 * The FILES_KEY of one campus-adapter: made once and kept owner-only (0600) in that service's data dir, so its
 * encrypted files stay readable across restarts. `--reset` removes it together with the files.
 */
export function filesKeyFor(serviceDir: string): string {
  const file = join(serviceDir, 'files.key')
  if (existsSync(file)) {
    const key = readFileSync(file, 'utf8').trim()
    if (key.length >= 32) return key
  }
  mkdirSync(serviceDir, { recursive: true })
  const key = randomBytes(32).toString('hex')
  writeFileSync(file, `${key}\n`, { mode: 0o600 })
  return key
}

/** What POST /documents answers (the fields the seeder and tests read). */
export type UploadedDocument = { sha256: `0x${string}`; kind: number; name: string; state: string; ref: `0x${string}` }

/** Multipart upload to a campus-adapter, as the portal sends it. */
export async function uploadDocument(
  to: { url: string; token: () => string },
  file: { bytes: Uint8Array; name: string },
  fields: Record<string, string | number>,
): Promise<UploadedDocument> {
  const form = new FormData()
  form.set('file', new File([file.bytes as Uint8Array<ArrayBuffer>], file.name, { type: 'application/pdf' }))
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v))
  const res = await fetch(`${to.url}/documents`, { method: 'POST', headers: { authorization: `Bearer ${to.token()}` }, body: form })
  const body = (await res.json().catch(() => ({}))) as UploadedDocument & { error?: string }
  if (!res.ok) throw new Error(`POST ${to.url}/documents → ${res.status}: ${body.error ?? JSON.stringify(body)}`)
  return body
}
