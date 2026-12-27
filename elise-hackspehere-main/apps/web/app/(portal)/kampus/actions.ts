'use server'
import { revalidatePath } from 'next/cache'
import { isAddress } from 'viem'
import { type ActionState, type DocCheckState, done, failed } from '@/lib/action-state'
import { aiApi, type DocumentCheck, sha256Of } from '@/lib/ai'
import { portalDb, requireUser } from '@/lib/auth'
import { documentsApi, fileProblem, hasFile } from '@/lib/documents'
import { getI18n, getT } from '@/lib/i18n'
import { type Action, can, type PortalUser } from '@/lib/permissions'
import { campusApi, FEE_TYPES, type FeeType, gatewayApi } from '@/lib/services'

const text = (form: FormData, key: string, max = 500) =>
  String(form.get(key) ?? '')
    .trim()
    .slice(0, max)
const semesterOf = (form: FormData) => {
  const n = Number(form.get('semester'))
  return Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : null
}

async function campusAdmin(action: Action) {
  const user = await requireUser()
  return can(user, action) ? user : null
}

const denied = async () => failed((await getT())('kampus.actions.denied'))

const POINTS: Record<string, number> = { A: 4, 'A-': 3.7, 'B+': 3.3, B: 3, 'B-': 2.7, 'C+': 2.3, C: 2, D: 1, E: 0 }
/** The IPK SIAKAD will record when the form leaves it empty: credit-weighted over every grade up to `semester`. */
async function gpaFromSiakad(user: PortalUser, nim: string, semester: number) {
  const s = await campusApi(user).student(nim)
  if (!s.ok) return { name: null, gpa: null }
  const gs = s.data.grades.filter(g => g.semester <= semester)
  const credits = gs.reduce((n, g) => n + g.credits, 0)
  const points = gs.reduce((n, g) => n + (POINTS[g.letter] ?? 0) * g.credits, 0)
  return { name: s.data.name, gpa: credits ? (points / credits).toFixed(2) : null }
}

const checkView = (c: DocumentCheck): DocCheckState => ({ id: c.id, result: c.result, label: c.label, note: c.note, findings: c.findings })

/**
 * The document check before a file is recorded. A mismatch (or an unreadable file) stops the first submit and shows
 * why; the same file submitted again is recorded anyway, and the check keeps saying so. AI off or unreachable: the
 * file is recorded as before, with a note.
 */
async function checkFirst(
  user: PortalUser,
  form: FormData,
  file: File,
  kind: 1 | 2,
  expected: unknown,
  submitLabel: string,
): Promise<{ stop: ActionState } | { check: DocCheckState | null; sha: string; note: string }> {
  const ai = aiApi(user)
  const t = await getT()
  const sha = await sha256Of(file)
  if (!ai.configured) return { check: null, sha, note: '' }
  const confirmedId = Number(form.get('cek_dokumen'))
  if (form.get('lanjut_dokumen') === sha && Number.isInteger(confirmedId) && confirmedId > 0)
    return {
      check: { id: confirmedId, result: 'tidak_cocok', label: '', note: '', findings: [] },
      sha,
      note: t('kampus.actions.check.proceeded'),
    }
  const r = await ai.checkDocument(file, kind, expected)
  if (!r.ok) return { check: null, sha, note: t('kampus.actions.check.unavailable', { error: r.error }) }
  const c = checkView(r.data)
  if (c.result === 'tidak_cocok' || c.result === 'tidak_terbaca')
    return {
      stop: {
        ok: false,
        message: t('kampus.actions.check.stop', { label: t(`documents.check.result.${c.result}`).toLowerCase(), submit: submitLabel }),
        check: c,
        confirm: { lanjut_dokumen: sha, cek_dokumen: String(c.id) },
      },
    }
  return {
    check: c,
    sha,
    note: c.result === 'cocok' ? t('kampus.actions.check.match') : t('kampus.actions.check.note', { note: c.note }),
  }
}

/** After the file was recorded: a check that did not match is marked "recorded anyway". */
async function markProceeded(user: PortalUser, c: DocCheckState | null, sha: string) {
  if (c?.id && (c.result === 'tidak_cocok' || c.result === 'tidak_terbaca')) await aiApi(user).proceed(c.id, sha)
}

export async function reportSemester(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('campus.report')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const semester = semesterOf(form)
  if (!semester) return failed(t('kampus.actions.report.badSemester'))
  const reason = text(form, 'reason', 1000)
  if (form.get('revision') === '1' && !reason) return failed(t('kampus.actions.report.reasonRequired'))
  // optional evidence: notarized first (bukti revisi, bound to this semester), then named in the report
  const file = form.get('evidence')
  let evidence: string | undefined
  let checked: Awaited<ReturnType<typeof checkFirst>> | null = null
  if (hasFile(file)) {
    const problem = fileProblem(file, t)
    if (problem) return failed(t('kampus.actions.report.evidenceProblem', { problem }))
    // the document check compares the evidence with the grades this revision changes, before anything is recorded
    const changes = await campusApi(user).changes(semester)
    checked = await checkFirst(
      user,
      form,
      file,
      1,
      { semester, changes: changes.ok ? changes.data.changes : [] },
      t('kampus.actions.report.evidenceSubmit'),
    )
    if ('stop' in checked) return checked.stop
    const up = await documentsApi(user).upload(file, { kind: 1, semester, note: reason.slice(0, 500) })
    if (!up.ok) return failed(t('kampus.actions.report.evidenceFailed', { error: up.error }))
    evidence = up.data.sha256
    await markProceeded(user, checked.check, checked.sha)
  }
  const res = await campusApi(user).report(semester, reason, evidence)
  revalidatePath('/kampus', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  const r = res.data
  const c = checked && !('stop' in checked) ? checked : null
  return done(
    t(r.revision ? 'kampus.actions.report.sentRevision' : 'kampus.actions.report.sentReport', {
      semester: f.semester(semester),
      feederId: String(r.feederId),
      count: r.recordCount ?? r.count,
      evidence: evidence ? t('kampus.actions.report.evidenceRecorded') : '',
      note: c?.note ?? '',
    }),
    { check: c?.check?.label ? c.check : null },
  )
}

export async function revealNow(_prev: ActionState, _form: FormData): Promise<ActionState> {
  const user = await campusAdmin('campus.reveal')
  if (!user) return denied()
  const t = await getT()
  const res = await campusApi(user).reveal()
  revalidatePath('/kampus', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  const opened = res.data.filter(x => x.action === 'revealed' || x.action === 'already-revealed').length
  const waiting = res.data.filter(x => x.action === 'waiting').length
  return done(
    opened
      ? t('kampus.actions.reveal.opened', { count: opened })
      : waiting
        ? t('kampus.actions.reveal.waiting')
        : t('kampus.actions.reveal.none'),
  )
}

export async function recordGraduation(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('campus.graduate')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const semester = semesterOf(form)
  const nim = text(form, 'nim', 40)
  const gpa = text(form, 'gpa', 8)
  if (!semester || !nim) return failed(t('kampus.actions.graduation.missing'))
  if (gpa && !(Number(gpa) >= 0 && Number(gpa) <= 4)) return failed(t('kampus.actions.graduation.badGpa'))
  // optional SK yudisium: notarized first (bound to this student and semester), then named in the decision
  const file = form.get('sk')
  let sk: string | undefined
  let checked: Awaited<ReturnType<typeof checkFirst>> | null = null
  if (hasFile(file)) {
    const problem = fileProblem(file, t)
    if (problem) return failed(t('kampus.actions.graduation.skProblem', { problem }))
    // the document check compares the SK with this yudisium (NIM, name from SIAKAD, IPK), before anything is recorded
    const siakad = await gpaFromSiakad(user, nim, semester)
    checked = await checkFirst(
      user,
      form,
      file,
      2,
      { semester, nim, name: siakad.name ?? '', gpa: gpa || siakad.gpa },
      t('kampus.actions.graduation.skSubmit'),
    )
    if ('stop' in checked) return checked.stop
    const up = await documentsApi(user).upload(file, { kind: 2, semester, nim })
    if (!up.ok) return failed(t('kampus.actions.graduation.skFailed', { error: up.error }))
    sk = up.data.sha256
    await markProceeded(user, checked.check, checked.sha)
  }
  const res = await campusApi(user).graduate(nim, semester, gpa || undefined, sk)
  revalidatePath('/kampus', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  const c = checked && !('stop' in checked) ? checked : null
  return done(
    t('kampus.actions.graduation.done', {
      nim,
      gpa: f.gpa(res.data.gpa),
      sk: sk ? t('kampus.actions.graduation.skRecorded') : '',
      semester: f.semester(semester),
      note: c?.note ?? '',
    }),
    { check: c?.check?.label ? c.check : null },
  )
}

export async function issueDiploma(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('diploma.issue')
  if (!user) return denied()
  const t = await getT()
  const nim = text(form, 'nim', 40)
  const holder = text(form, 'holder', 64)
  if (!nim) return failed(t('kampus.actions.diploma.pickGraduate'))
  if (!isAddress(holder, { strict: false })) return failed(t('kampus.actions.diploma.badHolder'))
  const res = await campusApi(user).issue(nim, holder)
  revalidatePath('/kampus', 'layout')
  revalidatePath('/beranda')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.diploma.issued', { tokenId: String(res.data.tokenId), nim, holder: res.data.holder }))
}

export async function revokeDiploma(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('diploma.revoke')
  if (!user) return denied()
  const t = await getT()
  const tokenId = Number(form.get('tokenId'))
  const reason = text(form, 'reason', 1000)
  if (!Number.isInteger(tokenId) || tokenId <= 0) return failed(t('kampus.actions.diploma.invalid'))
  if (!reason) return failed(t('kampus.actions.reasonRequired'))
  const res = await campusApi(user).revoke(tokenId, reason)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.diploma.revoked', { tokenId: String(tokenId) }))
}

/** Issues a KTM to the student's KTM address registered with the portal (never an address typed into the form). */
export async function issueCard(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('card.issue')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const nim = text(form, 'nim', 40)
  if (!nim) return failed(t('kampus.actions.card.pickStudent'))
  const wallet = await (await portalDb()).walletOf(user.program as string, nim, 'card')
  if (!wallet) return failed(t('kampus.actions.card.noWallet', { nim }))
  const res = await campusApi(user).issueCard(nim, wallet)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.card.issued', { cardId: String(res.data.cardId), nim, validUntil: f.dateTime(res.data.validUntil) }))
}

const cardIdOf = (form: FormData) => {
  const n = Number(form.get('cardId'))
  return Number.isInteger(n) && n > 0 ? n : null
}

/** Extends a KTM to the end of the next semester, backed by the newest agreed report. */
export async function renewCard(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('card.issue')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const cardId = cardIdOf(form)
  if (!cardId) return failed(t('kampus.actions.card.invalid'))
  const res = await campusApi(user).renewCard(cardId)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  if (res.data.reissued)
    return done(
      t('kampus.actions.card.reissued', {
        cardId: String(cardId),
        newId: String(res.data.cardId),
        validUntil: f.dateTime(res.data.validUntil),
      }),
    )
  return done(
    t('kampus.actions.card.renewed', {
      cardId: String(cardId),
      validUntil: f.dateTime(res.data.validUntil),
      semester: f.semester(res.data.semester),
    }),
  )
}

export async function revokeCard(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('card.revoke')
  if (!user) return denied()
  const t = await getT()
  const cardId = cardIdOf(form)
  const reason = text(form, 'reason', 1000)
  if (!cardId) return failed(t('kampus.actions.card.invalid'))
  if (!reason) return failed(t('kampus.actions.reasonRequired'))
  const res = await campusApi(user).revokeCard(cardId, reason)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.card.revoked', { cardId: String(cardId) }))
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/

/** Books a receipt the bank notified on-chain with the campus key (via campus-adapter). */
export async function bookPayment(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('payments.book')
  if (!user) return denied()
  const t = await getT()
  const receipt = text(form, 'receipt', 66)
  if (!HEX32.test(receipt)) return failed(t('kampus.actions.payment.badReceipt'))
  const res = await campusApi(user).book(receipt)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.payment.booked', { receipt: receipt.slice(0, 10) }))
}

/** Asks the bank to refund a payment to the refund address the student registered. */
export async function requestRefund(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('refund.request')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const receipt = text(form, 'receipt', 66)
  if (!HEX32.test(receipt)) return failed(t('kampus.actions.payment.badReceipt'))
  const ledger = await campusApi(user).payments()
  if (!ledger.ok) return failed(ledger.error)
  const row = ledger.data.find(r => r.receipt.toLowerCase() === receipt.toLowerCase())
  if (!row?.record) return failed(t('kampus.actions.payment.notInBook'))
  if (row.record.payer !== 'MAHASISWA') return failed(t('kampus.actions.payment.studentOnly'))
  const wallet = await (await portalDb()).walletOf(user.program as string, row.record.nim, 'payment')
  if (!wallet) return failed(t('kampus.actions.payment.noWallet', { nim: row.record.nim }))
  const res = await gatewayApi(user).requestRefund(receipt, wallet)
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(t('kampus.actions.payment.refunded', { amount: f.rupiah(res.data.amount), nim: row.record.nim }))
}

/** Publishes (a new version of) an official tariff in FeeSchedule with the campus key. */
export async function publishFee(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await campusAdmin('fees.publish')
  if (!user) return denied()
  const { t, f } = await getI18n()
  const academicYear = Number(form.get('academicYear'))
  const feeType = text(form, 'feeType', 20) as FeeType
  const golongan = Number(form.get('golongan') || 0)
  const amount = Number(text(form, 'amount', 20).replace(/[^\d]/g, ''))
  const reason = text(form, 'reason', 1000)
  if (!Number.isInteger(academicYear) || academicYear < 2000) return failed(t('kampus.actions.fee.badYear'))
  if (!FEE_TYPES.includes(feeType)) return failed(t('kampus.actions.fee.badType'))
  if (!Number.isInteger(golongan) || golongan < 0 || golongan > 255) return failed(t('kampus.actions.fee.badGroup'))
  if (!Number.isInteger(amount) || amount <= 0) return failed(t('kampus.actions.fee.badAmount'))
  const res = await campusApi(user).publishFee({ academicYear, feeType, golongan, amount, ...(reason ? { reason } : {}) })
  revalidatePath('/kampus', 'layout')
  if (!res.ok) return failed(res.error)
  return done(
    t('kampus.actions.fee.published', {
      feeType,
      year: `${academicYear}/${academicYear + 1}`,
      group: golongan ? t('kampus.actions.fee.group', { group: String(golongan) }) : '',
      amount: f.rupiah(amount),
      version: String(res.data.version + 1),
    }),
  )
}
