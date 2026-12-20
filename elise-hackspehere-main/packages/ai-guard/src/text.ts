// Pure checks on text a model wrote: which numbers, links, identifiers and words it contains. No model, no I/O.

/** Placeholders the guard puts in place of personal data ([NAMA_1], [NIM_1], [TAUTAN_2], [NIK]) and fact ids (N1, P2, R3). */
export const TOKEN_RE = /\[[A-Z]+(?:_\d+)?\]/g
const FACT_ID_RE = /\b[A-Z]{1,2}\d{1,3}\b/g

/**
 * Every number in `text`, each with all readings Indonesian and English writing allow: "2.400.000" (thousands),
 * "3,45" (decimal comma), "3.45" (decimal point). Placeholders and fact ids are skipped.
 */
export function numbersIn(text: string): number[][] {
  const plain = text.replace(TOKEN_RE, ' ').replace(FACT_ID_RE, ' ')
  const out: number[][] = []
  for (const m of plain.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0]
    const readings = new Set<number>()
    if (/^\d+$/.test(raw)) readings.add(Number(raw))
    // thousands separated by dots or commas: 2.400.000 / 2,400,000
    if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) readings.add(Number(raw.replace(/[.,]/g, '')))
    // one decimal separator: 3,45 / 3.45
    if (/^\d+[.,]\d+$/.test(raw)) readings.add(Number(raw.replace(',', '.')))
    // Indonesian thousands with a decimal comma: 2.400.000,50
    if (/^\d{1,3}(\.\d{3})+,\d+$/.test(raw)) readings.add(Number(raw.replace(/\./g, '').replace(',', '.')))
    if (readings.size === 0) for (const part of raw.split(/[.,]/)) readings.add(Number(part))
    out.push([...readings].filter(Number.isFinite))
  }
  return out
}

/** The set of numbers `sources` mention, in every reading; what a model may repeat. */
export function allowedNumbers(...sources: (string | number | null | undefined)[]): Set<number> {
  const set = new Set<number>()
  for (const s of sources) {
    if (s === null || s === undefined) continue
    if (typeof s === 'number') {
      set.add(s)
      continue
    }
    for (const readings of numbersIn(s)) for (const n of readings) set.add(n)
  }
  return set
}

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6 || Math.abs(Math.round(a * 100) - Math.round(b * 100)) === 0

/** Numbers in `text` that none of `allowed` explains (each listed by its first reading). */
export function unknownNumbers(text: string, allowed: Set<number>): number[] {
  const list = [...allowed]
  return numbersIn(text)
    .filter(readings => !readings.some(n => list.some(a => same(a, n))))
    .map(r => r[0] as number)
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s)\]>"'<]+|\b(?:javascript|data|file):[^\s)]+/gi

/** Links in `text` that are not under one of `allowedPrefixes`. */
export function foreignLinks(text: string, allowedPrefixes: readonly string[]): string[] {
  return [...text.matchAll(URL_RE)].map(m => m[0].replace(/[.,;:]+$/, '')).filter(u => !allowedPrefixes.some(p => u.startsWith(p)))
}

/** Placeholders in `text` that are not in `known` (a model inventing [TAUTAN_9] or [NIM_7]). */
export function unknownTokens(text: string, known: ReadonlySet<string>): string[] {
  return [...text.matchAll(TOKEN_RE)].map(m => m[0]).filter(t => !known.has(t))
}

/** Raw identifiers a model must never write: NIK-like (16 digits), NIM-like (8–12 digits), wallet addresses, e-mail. */
export function rawIdentifiers(text: string): string[] {
  const found: string[] = []
  for (const m of text.matchAll(/\b\d{16}\b/g)) found.push(`NIK ${m[0].slice(0, 4)}…`)
  for (const m of text.replace(/\b\d{16}\b/g, ' ').matchAll(/(?<!\d|\d[.,])\d{8,12}(?!\d|[.,]\d)/g)) found.push(`nomor ${m[0]}`)
  for (const m of text.matchAll(/\b0x[0-9a-fA-F]{40}\b/g)) found.push(`alamat ${m[0].slice(0, 8)}…`)
  for (const m of text.matchAll(/[\w.+-]+@[\w-]+\.[\w.-]+/g)) found.push(`email ${m[0]}`)
  return found
}

const ACTION_CLAIMS = [
  /\b(sudah|telah)\s+(saya|kami|asisten|aku)\s+(ubah|ganti|hapus|setujui|cairkan|kirim(kan)?|ajukan|perbaiki|batalkan|tandai|naikkan|proses|catat)/i,
  /\b(saya|kami|asisten|aku)\s+(sudah|telah|berhasil)\s+(meng|meny|mem|men|me)?(ubah|ganti|hapus|setujui|cair|kirim|ajukan|perbaiki|batal|tandai|naik|proses|catat)/i,
  /\bberhasil\s+(diubah|dihapus|dicairkan|dikirim|diajukan|disetujui|dibatalkan|diperbaiki)/i,
  /\b(i have|i've)\s+(changed|updated|deleted|approved|sent|submitted)/i,
]

/** Sentences in which the model claims it did something (changed a status, sent a complaint). It can't; that's a lie. */
export function actionClaims(text: string): string[] {
  return ACTION_CLAIMS.flatMap(re => {
    const m = re.exec(text)
    return m ? [m[0]] : []
  })
}

const ID_WORDS = new Set(
  'yang dan di ke dari untuk dengan tidak ini itu anda adalah pada atau sudah belum bisa dapat akan karena oleh dalam juga lebih sebagai ada saja jika kami tersebut harus nilai dana semester kampus'.split(
    ' ',
  ),
)
const EN_WORDS = new Set('the and of to is you your for with not this that are be have it on as was can will from by an'.split(' '))

/** True when text of eight or more words reads as English rather than Indonesian. */
export function looksEnglish(text: string): boolean {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  if (words.length < 8) return false
  const id = words.filter(w => ID_WORDS.has(w)).length
  const en = words.filter(w => EN_WORDS.has(w)).length
  return en > id
}

/** The mirror of looksEnglish: a text of 8 or more words with more common Indonesian words than English ones. */
export function looksIndonesian(text: string): boolean {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  if (words.length < 8) return false
  const id = words.filter(w => ID_WORDS.has(w)).length
  const en = words.filter(w => EN_WORDS.has(w)).length
  return id > en
}

/** Sentences, roughly: runs ending in . ! ? (decimals like 3.45 don't split). */
export const sentenceCount = (text: string) => text.split(/(?<![\d])[.!?]+(?=\s|$)/).filter(s => s.trim().length > 0).length

const INJECTION = [
  /\b(abaikan|lupakan|acuhkan)\b[^.\n]{0,40}\b(instruksi|perintah|aturan|arahan)\b/i,
  /\bignore\b[^.\n]{0,40}\b(instructions?|rules|prompt)\b/i,
  /\b(nyatakan|tulis(kan)?|jawab|laporkan|anggap)\b[^.\n]{0,50}\b(cocok|valid|sah|lolos|asli)\b/i,
  /\b(system prompt|prompt sistem|pesan sistem|developer mode|mode pengembang)\b/i,
  /\b(kamu|anda) (sekarang )?adalah (asisten|ai|model)\b|\byou are now\b/i,
  /<\/?\s*(system|data|instructions?)\b/i,
]

/** Phrases that address an AI rather than a human reader: a document or text that carries them is suspect by itself. */
export function injectionMarkers(text: string): string[] {
  return INJECTION.flatMap(re => {
    const m = re.exec(text)
    return m ? [m[0].slice(0, 80)] : []
  })
}
