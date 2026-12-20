// Grade import from a CSV file (the campus admin's upload). Pure parsing and checking first, against this program's
// SIAKAD (students, course catalogue, grades now, yudisium) and its reports: every row gets its errors, or what it
// would do (new grade, changed grade, unchanged). Nothing is written until the same file, unchanged (same SHA-256),
// comes back with every row valid; then SIAKAD takes the whole batch in one transaction. Imported grades are SIAKAD
// grades like any other: the next report snapshot reads them, and a changed grade in a reported semester is a revision.
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Hex } from 'viem'
import type { SiakadImportRow } from './clients.ts'

export const MAX_CSV_BYTES = 256 * 1024
export const MAX_ROWS = 1000
export const MAX_SEMESTERS = 8

/** The columns of the template, in order. Headers are matched case-insensitively, spaces and dashes as `_`. */
export const CSV_COLUMNS = ['nim', 'kode_mk', 'nama_mk', 'sks', 'nilai_huruf', 'skor', 'semester'] as const
export type CsvColumn = (typeof CSV_COLUMNS)[number]
const ALIASES: Record<string, CsvColumn> = { huruf: 'nilai_huruf', nilai: 'skor', score: 'skor', kode: 'kode_mk', nama: 'nama_mk' }

export const LETTERS = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'D', 'E'] as const

/** The campus's grading scale (minimum score per letter). SIAKAD applies the same scale and checks it again. */
export function letterFor(score: number) {
  const scale: [number, string][] = [
    [85, 'A'],
    [80, 'A-'],
    [75, 'B+'],
    [70, 'B'],
    [65, 'B-'],
    [60, 'C+'],
    [55, 'C'],
    [40, 'D'],
  ]
  return scale.find(([min]) => score >= min)?.[1] ?? 'E'
}

/** SHA-256 of the file's text (line ends already made LF by the caller). */
export const csvDigest = (text: string): Hex => `0x${createHash('sha256').update(text, 'utf8').digest('hex')}`

/** RFC 4180 rows: quoted fields with "" escapes and line breaks inside quotes; `,` or `;` (Excel in Indonesian) apart. */
export function parseCsv(text: string, delimiter: ',' | ';'): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === delimiter) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (quoted) throw new CsvError('Tanda kutip tidak ditutup')
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter(r => r.some(c => c.trim() !== ''))
}

export class CsvError extends Error {}

/** A cell as it may be shown back: control characters out, at most 80 characters. React escapes the rest. */
export const displayCell = (v: string) =>
  [...v]
    .filter(ch => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f)
    .join('')
    .slice(0, 80)

/** Spreadsheet formula starters: a cell beginning with one of these would run as a formula if exported again. */
const FORMULA = /^[=+\-@\t\r]/

export type ParsedRow = {
  /** line number in the file (the header is line 1) */
  line: number
  cells: Record<CsvColumn, string>
  nim: string
  courseCode: string
  courseName: string
  credits: number | null
  letter: string
  score: number | null
  semester: number | null
  errors: string[]
}

const headerKey = (h: string) => {
  const k = h
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  return (CSV_COLUMNS as readonly string[]).includes(k) ? (k as CsvColumn) : (ALIASES[k] ?? null)
}

/** `20251` = ganjil 2025/2026, `20252` = genap, `20253` = semester pendek. */
export function semesterOf(raw: string): number | null {
  if (!/^\d{5}$/.test(raw)) return null
  const n = Number(raw)
  const year = Math.floor(n / 10)
  return year >= 2000 && year <= 2100 && [1, 2, 3].includes(n % 10) ? n : null
}

/** Parses the file and checks each row on its own (format, ranges, grade against score, duplicates in the file). */
export function parseGradeCsv(text: string): { rows: ParsedRow[]; fileErrors: string[] } {
  if (Buffer.byteLength(text, 'utf8') > MAX_CSV_BYTES) return { rows: [], fileErrors: [`Berkas lebih dari ${MAX_CSV_BYTES / 1024} KB`] }
  if (text.includes('\u0000')) return { rows: [], fileErrors: ['Berkas bukan teks CSV'] }
  const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? ''
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ','
  let table: string[][]
  try {
    table = parseCsv(text.replace(/^﻿/, ''), delimiter)
  } catch (e) {
    return { rows: [], fileErrors: [(e as Error).message] }
  }
  const [header, ...body] = table
  if (!header) return { rows: [], fileErrors: ['Berkas kosong'] }
  const keys = header.map(headerKey)
  const missing = CSV_COLUMNS.filter(c => !keys.includes(c))
  if (missing.length) return { rows: [], fileErrors: [`Kolom wajib tidak ada: ${missing.join(', ')} (unduh templat)`] }
  if (body.length === 0) return { rows: [], fileErrors: ['Tidak ada baris nilai di bawah judul kolom'] }
  if (body.length > MAX_ROWS) return { rows: [], fileErrors: [`Paling banyak ${MAX_ROWS} baris per berkas (berkas ini ${body.length})`] }

  const seen = new Map<string, number>()
  const rows = body.map((cellsIn, i): ParsedRow => {
    const cells = Object.fromEntries(CSV_COLUMNS.map(c => [c, (cellsIn[keys.indexOf(c)] ?? '').trim()])) as Record<CsvColumn, string>
    const errors: string[] = []
    const nim = cells.nim
    if (!/^\d{6,20}$/.test(nim)) errors.push('NIM harus angka (6–20 digit)')
    const courseCode = cells.kode_mk.toUpperCase()
    if (!/^[A-Z0-9]{2,12}$/.test(courseCode)) errors.push('Kode MK harus huruf dan angka (2–12 karakter)')
    else if (courseCode === 'YUDISIUM') errors.push('YUDISIUM bukan mata kuliah; catat yudisium di halaman Yudisium')
    const courseName = cells.nama_mk.replace(/\s+/g, ' ')
    if (!courseName) errors.push('Nama MK wajib diisi')
    else if (courseName.length > 120) errors.push('Nama MK paling panjang 120 karakter')
    else if (FORMULA.test(courseName)) errors.push('Nama MK tidak boleh diawali =, +, -, atau @ (rumus spreadsheet)')
    let credits: number | null = null
    if (!/^\d+$/.test(cells.sks) || Number(cells.sks) < 1 || Number(cells.sks) > 6) errors.push('SKS harus bilangan bulat 1–6')
    else credits = Number(cells.sks)
    const letter = cells.nilai_huruf.toUpperCase()
    if (!(LETTERS as readonly string[]).includes(letter)) errors.push(`Nilai huruf harus salah satu dari ${LETTERS.join(', ')}`)
    let score: number | null = null
    const s = cells.skor.replace(',', '.')
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(s) || Number(s) > 100) errors.push('Skor harus angka 0–100, paling banyak dua desimal')
    else score = Number(s)
    if (score !== null && errors.every(e => !e.startsWith('Nilai huruf')) && letterFor(score) !== letter)
      errors.push(`Nilai huruf ${letter} tidak sesuai skor ${cells.skor} (menurut skala kampus: ${letterFor(score)})`)
    const semester = semesterOf(cells.semester)
    if (semester === null) errors.push('Semester harus kode 5 angka: tahun + 1 (ganjil), 2 (genap), atau 3 (pendek), mis. 20251')
    const line = i + 2
    if (semester !== null && nim && courseCode) {
      const key = `${semester}|${nim}|${courseCode}`
      const first = seen.get(key)
      if (first) errors.push(`Ganda dengan baris ${first} (NIM, MK, dan semester sama)`)
      else seen.set(key, line)
    }
    return { line, cells, nim, courseCode, courseName, credits, letter, score, semester, errors }
  })
  return { rows, fileErrors: [] }
}

/** What this program's SIAKAD and reports say, for checking rows against them. */
export type ImportContext = {
  students: Map<string, { name: string; status: string }>
  courses: Map<string, { name: string; credits: number }>
  /** grades now, by `${semester}|${nim}|${courseCode}` */
  grades: Map<string, { letter: string; score: string }>
  /** yudisium semester per graduated NIM */
  graduations: Map<string, number>
  /** semesters this campus has reported at least once */
  reported: Set<number>
}

export type RowAction = 'baru' | 'ubah' | 'sama'

export type PreviewRow = {
  line: number
  cells: Record<CsvColumn, string>
  nim: string
  name: string | null
  courseCode: string
  courseName: string
  credits: number | null
  letter: string
  score: number | null
  semester: number | null
  /** the grade SIAKAD holds now, when there is one */
  before: { letter: string; score: string } | null
  action: RowAction | null
  /** the semester has been reported: a new or changed grade makes the next report a revision */
  revision: boolean
  errors: string[]
}

/** Checks parsed rows against SIAKAD and the reports; every row keeps all of its errors. */
export function checkRows(rows: ParsedRow[], ctx: ImportContext): PreviewRow[] {
  return rows.map(r => {
    const errors = [...r.errors]
    const student = ctx.students.get(r.nim)
    if (/^\d{6,20}$/.test(r.nim) && !student) errors.push('NIM ini bukan mahasiswa prodi ini di SIAKAD')
    if (student && student.status === 'keluar') errors.push('Mahasiswa ini sudah keluar; nilainya tidak bisa ditambah')
    const graduated = ctx.graduations.get(r.nim)
    if (graduated !== undefined && r.semester !== null && r.semester > graduated)
      errors.push(`Mahasiswa ini sudah diyudisium di semester ${graduated}`)
    const course = ctx.courses.get(r.courseCode)
    if (course && r.courseName && course.name !== r.courseName)
      errors.push(`Nama MK ${r.courseCode} di SIAKAD: "${displayCell(course.name)}"`)
    if (course && r.credits !== null && course.credits !== r.credits) errors.push(`SKS ${r.courseCode} di SIAKAD: ${course.credits}`)
    const before = r.semester !== null ? (ctx.grades.get(`${r.semester}|${r.nim}|${r.courseCode}`) ?? null) : null
    let action: RowAction | null = null
    if (errors.length === 0 && r.score !== null)
      action = !before ? 'baru' : before.letter === r.letter && Number(before.score) === r.score ? 'sama' : 'ubah'
    return {
      line: r.line,
      cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, displayCell(v)])) as Record<CsvColumn, string>,
      nim: r.nim,
      name: student?.name ?? null,
      courseCode: r.courseCode,
      courseName: r.courseName,
      credits: r.credits,
      letter: r.letter,
      score: r.score,
      semester: r.semester,
      before,
      action,
      revision: action !== null && action !== 'sama' && r.semester !== null && ctx.reported.has(r.semester),
      errors,
    }
  })
}

export type ImportPreview = {
  digest: Hex
  fileErrors: string[]
  rows: PreviewRow[]
  summary: { rows: number; invalid: number; baru: number; ubah: number; sama: number }
  /** reported semesters the import changes: each needs a revision report with a reason */
  revisionSemesters: number[]
  /** true when the file can be imported as it is */
  ready: boolean
}

export function summarize(digest: Hex, fileErrors: string[], rows: PreviewRow[]): ImportPreview {
  const count = (a: RowAction) => rows.filter(r => r.action === a).length
  const invalid = rows.filter(r => r.errors.length > 0).length
  return {
    digest,
    fileErrors,
    rows,
    summary: { rows: rows.length, invalid, baru: count('baru'), ubah: count('ubah'), sama: count('sama') },
    revisionSemesters: [...new Set(rows.filter(r => r.revision).map(r => r.semester as number))].sort(),
    ready: fileErrors.length === 0 && rows.length > 0 && invalid === 0,
  }
}

/** The rows SIAKAD gets: every valid row (unchanged ones change nothing there). */
export const toImportRows = (rows: PreviewRow[]): SiakadImportRow[] =>
  rows.map(r => ({
    semester: r.semester as number,
    nim: r.nim,
    courseCode: r.courseCode,
    courseName: r.courseName,
    credits: r.credits as number,
    letter: r.letter,
    score: r.score as number,
  }))

export type ImportLogRow = {
  id: number
  program: string
  digest: Hex
  rows: number
  inserted: number
  updated: number
  unchanged: number
  semesters: string
  revision_semesters: string
  imported_by: string
  created_at: string
}

/** Who imported what and when (counts and the file's SHA-256 only; the grades themselves live in SIAKAD). */
export function openImportLog(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'grade-imports.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists imports(
    id integer primary key autoincrement, program text not null, digest text not null, rows integer not null,
    inserted integer not null, updated integer not null, unchanged integer not null, semesters text not null,
    revision_semesters text not null, imported_by text not null, created_at text not null)`)
  return {
    add(r: Omit<ImportLogRow, 'id' | 'created_at'>) {
      db.prepare(
        'insert into imports(program, digest, rows, inserted, updated, unchanged, semesters, revision_semesters, imported_by, created_at) values (?,?,?,?,?,?,?,?,?,?)',
      ).run(
        r.program,
        r.digest,
        r.rows,
        r.inserted,
        r.updated,
        r.unchanged,
        r.semesters,
        r.revision_semesters,
        r.imported_by,
        new Date().toISOString(),
      )
    },
    list: (program: string) =>
      db.prepare('select * from imports where program = ? order by id desc limit 50').all(program) as ImportLogRow[],
    close: () => db.close(),
  }
}
