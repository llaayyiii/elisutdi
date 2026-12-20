// Eligibility decisions from government-accessible data only: what each program reported to Neo Feeder for the
// semester, the report both sides agreed on (the submission whose root is AcademicAnchor.alignedRoot), and the
// program's on-chain status. No campus API is consulted.
import { CONTEXT_COURSE, type GradeRecord } from '@elise/hashing'

export type Result = 'LULUS' | 'DITAHAN'

/** One program's view for a semester. `status` null: the program is not registered on the network. */
export type ProgramView = {
  program: string
  status: 'MENUNGGU' | 'SELARAS' | 'SELISIH' | null
  /** records of the agreed submission (root = alignedRoot), null when none matches */
  agreed: GradeRecord[] | null
  /** records of the newest submission */
  latest: GradeRecord[] | null
}

/**
 * `record` backs a LULUS: the student's reserved scholarship record ("@DANA") of the agreed report, the one
 * EducationFund.authorize accepts. Its NIM hash is salted for scholarships only, so the fund's trail can't be matched
 * to the NIM hash a diploma or grade proof discloses.
 */
export type Decision = { nim: string; result: Result; reason: string; program: string | null; record: GradeRecord | null }

export const REASONS = {
  eligible: 'Tercatat di laporan terverifikasi semester ini; bukti Merkle cocok dengan root di jaringan',
  notReported: 'Tidak terlapor ke PDDikti semester ini (kemungkinan penerima fiktif)',
  unregistered: 'Program studi tidak terdaftar di jaringan',
  notAgreed: 'Tidak ada di laporan yang disepakati kampus dan PDDikti (hanya di kiriman yang belum disepakati)',
  pending: (p: string) => `Laporan ${p} semester ini belum disepakati kampus dan PDDikti`,
  discrepancy: (p: string) => `Laporan ${p} berstatus data berbeda: kampus mengubah data setelah disepakati, tunggu kesepakatan ulang`,
  badProof: 'Bukti Merkle tidak cocok dengan catatan di jaringan',
  noFundRecord: 'Laporan terverifikasi semester ini belum memuat catatan beasiswa mahasiswa ini; minta kampus melaporkan ulang semesternya',
  noWallet: 'Lolos cek data, tetapi mahasiswa belum mendaftarkan dompet: dana tidak bisa diotorisasi tanpa alamat penerima',
} as const

const norm = (nim: string) => nim.trim().toUpperCase()

export function decide(nimIn: string, views: ProgramView[]): Decision {
  const nim = norm(nimIn)
  const find = (rs: GradeRecord[] | null) => rs?.find(r => norm(r.nim) === nim) ?? null
  const where = views.filter(v => find(v.agreed) || find(v.latest))
  const held = (reason: string, program: string | null = null): Decision => ({ nim, result: 'DITAHAN', reason, program, record: null })
  if (!where.length) return held(REASONS.notReported)
  const ok = where.find(v => v.status === 'SELARAS' && find(v.agreed))
  if (ok) {
    const record = ok.agreed?.find(r => norm(r.nim) === nim && r.courseCode.trim().toUpperCase() === CONTEXT_COURSE.fund) ?? null
    if (!record) return held(REASONS.noFundRecord, ok.program)
    return { nim, result: 'LULUS', reason: REASONS.eligible, program: ok.program, record }
  }
  const v = where[0] as ProgramView
  if (v.status === null) return held(REASONS.unregistered, v.program)
  if (v.status === 'SELISIH') return held(REASONS.discrepancy(v.program), v.program)
  if (v.status === 'MENUNGGU') return held(REASONS.pending(v.program), v.program)
  return held(REASONS.notAgreed, v.program)
}

export const DISBURSEMENT_STATES = ['NONE', 'AUTHORIZED', 'SETTLED', 'ACKNOWLEDGED', 'DISPUTED', 'CANCELLED'] as const
export type DisbursementState = (typeof DISBURSEMENT_STATES)[number]
export type Acknowledgement = 'ACKNOWLEDGED' | 'DISPUTED' | 'PENDING' | 'OVERDUE' | null

/** Where the student's confirmation stands: PENDING after payout until `deadlineSec` has passed, then OVERDUE. */
export function acknowledgement(
  state: DisbursementState,
  settledAt: number,
  now: number,
  deadlineSec: number,
): { status: Acknowledgement; dueAt: number | null } {
  if (state === 'ACKNOWLEDGED' || state === 'DISPUTED') return { status: state, dueAt: settledAt + deadlineSec }
  if (state !== 'SETTLED') return { status: null, dueAt: null }
  const dueAt = settledAt + deadlineSec
  return { status: now > dueAt ? 'OVERDUE' : 'PENDING', dueAt }
}
