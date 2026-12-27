// Grade import from a CSV file, through the program's campus-adapter: the file is checked there against SIAKAD and
// shown row by row before anything is written; on confirmation the same file (same SHA-256) is checked again and
// written to SIAKAD in one go. The portal keeps nothing of it.
import { demoCampusSim, readOnlyDemoError } from './demo-mode.ts'
import { json, target } from './documents.ts'
import type { PortalUser } from './permissions.ts'
import type { Result } from './services.ts'

export const MAX_CSV_BYTES = 256 * 1024
export const MAX_CSV_ROWS = 1000

export const CSV_COLUMNS = ['nim', 'kode_mk', 'nama_mk', 'sks', 'nilai_huruf', 'skor', 'semester'] as const
export type CsvColumn = (typeof CSV_COLUMNS)[number]

/** The template offered for download: the header and two example rows (Ahmad and Siti, simulated). */
export const GRADE_CSV_TEMPLATE = [
  CSV_COLUMNS.join(','),
  '2305110001,IF3301,Kecerdasan Buatan,3,A-,82.5,20252',
  '2305110002,IF3301,Kecerdasan Buatan,3,B+,76,20252',
  '',
].join('\r\n')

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
  before: { letter: string; score: string } | null
  action: 'baru' | 'ubah' | 'sama' | null
  revision: boolean
  errors: string[]
}

export type ImportPreview = {
  digest: string
  fileErrors: string[]
  rows: PreviewRow[]
  summary: { rows: number; invalid: number; baru: number; ubah: number; sama: number }
  revisionSemesters: number[]
  ready: boolean
}

export type ImportResult = {
  inserted: number
  updated: number
  unchanged: number
  digest: string
  semesters: number[]
  revisionSemesters: number[]
}

export type ImportLog = {
  id: number
  digest: string
  rows: number
  inserted: number
  updated: number
  unchanged: number
  semesters: number[]
  revisionSemesters: number[]
  importedBy: string
  createdAt: string
}

/** The file as text: UTF-8 (with or without BOM), or Windows-1252 as older spreadsheet programs save it. */
export function csvText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export function gradeImportApi(user: PortalUser) {
  const t = target(user)
  const sim = !t && demoCampusSim(user.program)
  const post = <T>(path: string, body: unknown) =>
    sim
      ? Promise.resolve(readOnlyDemoError<T>())
      : json<T>(t, user, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return {
    preview: (csv: string) => post<ImportPreview>('/grades/import/preview', { csv }),
    commit: (csv: string, digest: string) => post<ImportResult>('/grades/import', { csv, digest }),
    history: () =>
      t
        ? json<ImportLog[]>(t, user, '/grades/imports')
        : sim
          ? Promise.resolve<Result<ImportLog[]>>({ ok: true, data: [] })
          : json<ImportLog[]>(t, user, '/grades/imports'),
  }
}
