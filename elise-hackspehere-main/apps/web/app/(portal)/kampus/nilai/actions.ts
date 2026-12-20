'use server'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/auth'
import { csvText, gradeImportApi, type ImportPreview, type ImportResult, MAX_CSV_BYTES } from '@/lib/grade-import'
import { getI18n, getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'

/** What the import form shows: the checked rows (and the file text to confirm with), or the result of the write. */
export type ImportState = {
  ok: boolean
  message: string
  preview?: ImportPreview
  /** the exact text that was checked; sent back unchanged on confirmation */
  csv?: string
  fileName?: string
  result?: ImportResult
} | null

const denied = async () => ({ ok: false, message: (await getT())('kampus.grades.import.error.denied') })

/** Step 1: read the file and let the campus check every row. Nothing is written. */
export async function previewImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireUser()
  if (!can(user, 'grades.import')) return denied()
  const t = await getT()
  const file = form.get('file')
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: t('kampus.grades.import.error.noFile') }
  if (file.size > MAX_CSV_BYTES) return { ok: false, message: t('kampus.grades.import.error.tooLarge', { kb: MAX_CSV_BYTES / 1024 }) }
  const csv = csvText(new Uint8Array(await file.arrayBuffer()))
  const res = await gradeImportApi(user).preview(csv)
  if (!res.ok) return { ok: false, message: res.error }
  const p = res.data
  const name = file.name.slice(0, 120)
  if (p.fileErrors.length) return { ok: false, message: p.fileErrors.join(' '), preview: p, fileName: name }
  if (!p.ready)
    return {
      ok: false,
      message: t('kampus.grades.import.error.rejected', { invalid: p.summary.invalid, rows: p.summary.rows }),
      preview: p,
      fileName: name,
    }
  return {
    ok: true,
    message: t('kampus.grades.import.ready', { rows: p.summary.rows, new: p.summary.baru, changed: p.summary.ubah, same: p.summary.sama }),
    preview: p,
    csv,
    fileName: name,
  }
}

/** Step 2: the same text again; the campus checks it from scratch and writes it to SIAKAD in one go. */
export async function commitImport(_prev: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireUser()
  if (!can(user, 'grades.import')) return denied()
  const { t, f } = await getI18n()
  const csv = String(form.get('csv') ?? '')
  const digest = String(form.get('digest') ?? '')
  if (!csv || !/^0x[0-9a-f]{64}$/.test(digest)) return { ok: false, message: t('kampus.grades.import.error.unchecked') }
  const res = await gradeImportApi(user).commit(csv, digest)
  revalidatePath('/kampus/nilai')
  revalidatePath('/kampus/pelaporan')
  if (!res.ok) return { ok: false, message: t('kampus.grades.import.error.commit', { error: res.error }) }
  const r = res.data
  const revisions = r.revisionSemesters.length
    ? t('kampus.grades.import.revisionNote', { semesters: f.list(r.revisionSemesters.map(f.semester)) })
    : ''
  return {
    ok: true,
    message: t('kampus.grades.import.saved', { inserted: r.inserted, updated: r.updated, unchanged: r.unchanged, revisions }),
    result: r,
  }
}
