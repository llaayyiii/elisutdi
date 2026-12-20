'use server'
import { revalidatePath } from 'next/cache'
import { type ActionState, done, failed } from '@/lib/action-state'
import { requireUser } from '@/lib/auth'
import { hasFile } from '@/lib/documents'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { MAX_SUPPORTING_BYTES, STATEMENT_MAX, STATEMENT_MIN, scholarshipApi } from '@/lib/scholarships'
import { fundService } from '@/lib/services'

/** A student applies in an open window of one funder, with a statement and optionally one supporting document. */
export async function applyScholarship(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  const t = await getT()
  if (!can(user, 'student.self')) return failed(t('mahasiswa.apply.error.studentOnly'))
  const funder = fundService(String(form.get('funder') ?? ''))
  const windowId = Number(form.get('window'))
  if (!funder || !Number.isInteger(windowId) || windowId <= 0) return failed(t('mahasiswa.apply.error.window'))
  const statement = String(form.get('statement') ?? '').trim()
  if (statement.length < STATEMENT_MIN || statement.length > STATEMENT_MAX)
    return failed(t('mahasiswa.apply.error.statement', { min: STATEMENT_MIN, max: STATEMENT_MAX }))
  const file = form.get('document')
  let document: { name: string; base64: string } | undefined
  if (hasFile(file)) {
    if (file.size > MAX_SUPPORTING_BYTES) return failed(t('mahasiswa.apply.error.file'))
    document = { name: file.name, base64: Buffer.from(await file.arrayBuffer()).toString('base64') }
  }
  const res = await scholarshipApi(user, funder).apply(windowId, statement, document)
  revalidatePath('/mahasiswa/beasiswa')
  if (!res.ok) return failed(res.error)
  return done(t('mahasiswa.apply.done', { funder: funder.name }))
}
