// Calls from the portal to the institutions' services. Every request carries a fresh short-lived token signed with
// that service's own secret and naming the signed-in user; the service decides again what the user may do.
import type { CardHolderPackage, DiplomaPackage } from '@elise/credentials'
import {
  ATTESTER_AUDIENCE,
  BANK_GATEWAY_AUDIENCE,
  campusAudience,
  KIP_AUDIENCE,
  SCANNER_AUDIENCE,
  signServiceToken,
  type TokenSubject,
} from '@elise/service-auth'
import { campusOf, config, type FundService } from './config.ts'
import {
  DEMO_FUNDERS,
  demoAttestations,
  demoAttesterSim,
  demoAudit,
  demoBankSim,
  demoBatchDetail,
  demoBatches,
  demoCampusSim,
  demoCampusStatus,
  demoCardDetail,
  demoCards,
  demoDiplomaDetail,
  demoDiplomas,
  demoDisbursements,
  demoFees,
  demoFunds,
  demoFundsSim,
  demoGatewaySim,
  demoGrades,
  demoLedger,
  demoPendingChanges,
  demoQueue,
  demoReceipt,
  demoRefunds,
  demoReports,
  demoSettlements,
  demoSiakadStudents,
  demoStatement,
  demoStudentRecord,
  readOnlyDemoError,
} from './demo-mode.ts'
import { isSuperadmin, type PortalUser } from './permissions.ts'

// loaded on first use, so node tests of the pure helpers here never pull in next/headers
const getT = async () => (await import('./i18n/server.ts')).getT()

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string }

const TOKEN_TTL_SEC = 60
const TIMEOUT_MS = 60_000

export const subjectOf = (user: PortalUser): TokenSubject => ({
  sub: user.login,
  role: user.role,
  ...(user.program && user.role !== 'pemerintah' ? { program: user.program } : {}),
  ...(user.role === 'mahasiswa' && user.nim ? { nim: user.nim } : {}),
  ...(isSuperadmin(user) ? { perms: ['superadmin' as const] } : {}),
})

export async function call<T>(
  target: { url: string; secret: string; aud: string },
  user: PortalUser,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
): Promise<Result<T>> {
  const token = signServiceToken(target.secret, { ...subjectOf(user), aud: target.aud }, { ttlSec: TOKEN_TTL_SEC })
  let res: Response
  try {
    res = await fetch(`${target.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    const t = await getT()
    return {
      ok: false,
      status: 503,
      error: t('errors.service.unreachable', {
        reason: t((e as Error).name === 'TimeoutError' ? 'errors.service.timeout' : 'errors.service.connection'),
      }),
    }
  }
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {}
  if (!res.ok) {
    const err = (json as { error?: string; revert?: string | null } | null) ?? {}
    const t = await getT()
    // the services answer in Indonesian; the portal says in the reader's language that it was refused, and keeps the detail
    const detail = [err.error, err.revert ? `(${err.revert})` : ''].join(' ').trim()
    return {
      ok: false,
      status: res.status,
      error: err.error ? t('errors.service.refused', { detail }) : `${t('errors.service.status', { status: res.status })} ${detail}`.trim(),
    }
  }
  return { ok: true, data: json as T }
}

// ---- campus-adapter ----

export type Entry = { root: string; count: number; timestamp: number; reasonHash: string }
export type Round = { issuerSeal: string; authoritySeal: string; openedAt: number; issuerRevealed: boolean; authorityRevealed: boolean }
export type Status = 'MENUNGGU' | 'SELARAS' | 'SELISIH'
export type CampusStatus = {
  program: string
  semester: number
  status: Status
  countDiff: number
  alignedRoot: string
  round: Round
  history: { issuer: Entry[]; authority: Entry[] }
}
export type ReportRow = {
  id: number
  semester: number
  root: string
  /** every leaf of the fingerprint (sealed on-chain), incl. the reserved KTM and scholarship records */
  count: number
  /** grades and yudisium decisions: what people read as the report's records (absent from older adapters) */
  recordCount?: number
  reason: string
  feeder_id: number
  state: 'sealing' | 'committed' | 'revealed' | 'superseded' | 'failed'
  commit_tx: string | null
  reveal_tx: string | null
  error: string | null
  created_at: string
}
export type SiakadGrade = {
  nim: string
  name: string
  courseCode: string
  courseName: string
  credits: number
  letter: string
  score: string
  version: number
}
export type Graduation = { nim: string; semester: number; gpa: string }
export type SemesterGrades = { program: string; semester: number; grades: SiakadGrade[]; graduations: Graduation[] }
export type StudentRecord = {
  nim: string
  name: string
  program: string
  grades: { semester: number; courseCode: string; courseName: string; credits: number; letter: string; score: string; version: number }[]
  graduation: { semester: number; gpa: string } | null
}
export type DiplomaSummary = {
  tokenId: number
  nim: string
  name: string
  holder: string
  semester: number
  mintTx: string | null
  revoked: { reason: string; tx: string } | null
  createdAt: string
}
export type DiplomaDetail = {
  tokenId: number
  nim: string
  holder: string
  semester: number
  mintTx: string | null
  revoked: { reason: string; tx: string } | null
  package: DiplomaPackage
}
export type CardState = 'TIDAK_ADA' | 'AKTIF' | 'KEDALUWARSA' | 'DICABUT' | 'DIGANTIKAN'
/** campus-adapter GET /cards: an issued KTM with its on-chain state (no salts, no photo). */
export type CardSummary = {
  cardId: number
  nim: string
  name: string
  holder: string
  status: 'aktif' | 'cuti'
  semester: number
  validUntil: number
  state: CardState
  revoked: { reason: string; tx: string | null } | null
  replacedBy: number | null
  issueTx: string | null
  createdAt: string
}
/** GET /cards/:id: the holder package (field salts) and the pas foto the `foto` digest covers. */
export type CardDetail = CardSummary & { photo: string; package: CardHolderPackage }
export type SiakadStudentRow = {
  nim: string
  name: string
  program: string
  email: string
  prodi: string
  fakultas: string
  jenjang: string
  angkatan: string
  status: 'aktif' | 'cuti' | 'keluar' | 'lulus'
}
export type ProofResponse = {
  programId: `0x${string}`
  semesterId: number
  fields: readonly [`0x${string}`, string, number, string, number, number]
  proof: `0x${string}`[]
  leaf: string
  root: string
}
/** campus-adapter GET /reports/changes: grades in SIAKAD that differ from the latest report of the semester. */
export type PendingChanges = {
  program: string
  semester: number
  reported: boolean
  changes: {
    nim: string
    name: string | null
    courseCode: string
    courseName: string | null
    before: { letter: string; score: string } | null
    after: { letter: string; score: string } | null
  }[]
}
export type ReportResult = {
  id: number
  feederId: number
  semester: number
  root: string
  /** every leaf of the fingerprint (sealed on-chain) */
  count: number
  /** grades and yudisium decisions, without the reserved KTM and scholarship records */
  recordCount?: number
  revision: boolean
  commitTx: string
}

export function campusTarget(user: PortalUser) {
  const c = campusOf(user.program)
  if (!c) return null
  return { url: c.url, secret: c.secret, aud: campusAudience(c.program) }
}

const noCampus = async () => ({ ok: false as const, status: 503, error: (await getT())('errors.service.noCampus') })
const q = encodeURIComponent

/** campus-adapter of the user's own program (staff or student). */
export function campusApi(user: PortalUser) {
  const t = campusTarget(user)
  const sim = !t && demoCampusSim(user.program)
  const program = user.program ?? ''
  const get = <T>(path: string, fallback?: () => Result<T>) =>
    t ? call<T>(t, user, 'GET', path) : sim && fallback ? Promise.resolve(fallback()) : noCampus()
  const post = <T>(path: string, body: unknown = {}) =>
    t ? call<T>(t, user, 'POST', path, body) : sim ? Promise.resolve(readOnlyDemoError<T>()) : noCampus()
  const ok = <T>(data: T): Result<T> => ({ ok: true, data })
  return {
    status: (semester: number) => get<CampusStatus>(`/status/${semester}`, () => ok(demoCampusStatus(program, semester))),
    reports: (semester: number) => get<ReportRow[]>(`/reports?semester=${semester}`, () => ok(demoReports(program, semester))),
    changes: (semester: number) =>
      get<PendingChanges>(`/reports/changes?semester=${semester}`, () => ok(demoPendingChanges(program, semester))),
    report: (semester: number, reason: string, evidence?: string) =>
      post<ReportResult>('/reports', { semester, reason, ...(evidence ? { evidence } : {}) }),
    reveal: () => post<{ id: number; semester: number; action: string }[]>('/reveal'),
    grades: (semester: number) => get<SemesterGrades>(`/siakad/grades?semester=${semester}`, () => ok(demoGrades(program, semester))),
    graduate: (nim: string, semester: number, gpa?: string, sk?: string) =>
      post<Graduation>('/graduations', { nim, semester, ...(gpa ? { gpa } : {}), ...(sk ? { sk } : {}) }),
    student: (nim: string) => get<StudentRecord>(`/students/${q(nim)}`, () => ok(demoStudentRecord(program, nim))),
    proof: (semester: number, nim: string, course: string) =>
      t
        ? call<ProofResponse>(t, user, 'GET', `/proof?semester=${semester}&nim=${q(nim)}&course=${q(course)}`)
        : sim
          ? Promise.resolve<Result<ProofResponse>>({
              ok: false,
              status: 503,
              error: 'Tautan bukti Merkle membutuhkan layanan kampus & blockchain aktif.',
            })
          : noCampus(),
    diplomas: () => get<DiplomaSummary[]>('/diplomas', () => ok(demoDiplomas(user))),
    diploma: (tokenId: number) => get<DiplomaDetail>(`/diplomas/${tokenId}`, () => demoDiplomaDetail(user, tokenId)),
    issue: (nim: string, holder: string) => post<DiplomaDetail>('/diplomas', { nim, holder }),
    revoke: (tokenId: number, reason: string) => post<{ tokenId: number; tx: string }>(`/diplomas/${tokenId}/revoke`, { reason }),
    cards: () => get<CardSummary[]>('/cards', () => ok(demoCards(user))),
    card: (cardId: number) => get<CardDetail>(`/cards/${cardId}`, () => demoCardDetail(user, cardId)),
    issueCard: (nim: string, holder: string) => post<CardDetail>('/cards', { nim, holder }),
    /** Extends the card; when a newer pas foto was approved, a new card replaces it instead (`reissued`). */
    renewCard: (cardId: number) =>
      post<{ cardId: number; semester: number; validUntil: number; tx: string; reissued?: boolean; replaces?: number | null }>(
        `/cards/${cardId}/renew`,
      ),
    revokeCard: (cardId: number, reason: string) => post<{ cardId: number; tx: string }>(`/cards/${cardId}/revoke`, { reason }),
    siakadStudents: () => get<SiakadStudentRow[]>('/siakad/students', () => ok(demoSiakadStudents(program))),
    payments: (nim?: string) => get<LedgerRow[]>(`/payments${nim ? `?nim=${q(nim)}` : ''}`, () => ok(demoLedger(user, nim))),
    book: (receipt: string) => post<{ receipt: string; state: string }>(`/payments/${q(receipt)}/book`),
    fees: () => get<Tariff[]>('/fees', () => ok(demoFees())),
    publishFee: (t: { academicYear: number; feeType: FeeType; golongan: number; amount: number; reason?: string }) =>
      post<{ version: number; tx: string; effectiveFrom: number }>('/fees', t),
  }
}

// ---- payments: shared shapes ----

export const FEE_TYPES = ['UKT', 'SPI_IPI', 'WISUDA', 'KKN', 'DENDA', 'LAINNYA'] as const
export type FeeType = (typeof FEE_TYPES)[number]
export type RefundState = 'REFUND_RECORDED' | 'REFUND_CONFIRMED' | 'REFUND_DISPUTED'

/** campus-adapter GET /payments: every receipt on-chain for the program next to the campus book. */
export type LedgerRow = {
  receipt: string
  feeType: FeeType
  bankAt: number
  campusAt: number
  state: 'COCOK' | 'TIDAK DICATAT KAMPUS' | 'TANPA KONFIRMASI BANK' | 'DIHAPUS DARI BUKU KAMPUS'
  record: {
    nim: string
    semester: number
    payer: 'MAHASISWA' | 'KIP'
    amount: number
    paidAt: number
    golongan: number | null
    bookState: 'received' | 'booking' | 'booked' | 'failed'
  } | null
  refund: { state: RefundState; refundReceipt: string } | null
  doubleCharged: boolean
}

export type Tariff = {
  academicYear: number
  feeType: FeeType
  golongan: number
  current: { amount: number; effectiveFrom: number } | null
  versions: { amount: number; effectiveFrom: number; publishedAt: number; publisher: string; reasonHash: string; reason: string | null }[]
}

export type Flag = { kind: 'TARIF_TIDAK_SESUAI' | 'TARIF_BELUM_TERBIT' | 'BAYAR_GANDA'; detail: Record<string, unknown> }

/** bank-gateway GET /settlements: what the bank settled, with the chain write and campus notice status. */
export type Settlement = {
  bank_id: number
  kind: 'PAYMENT' | 'TRANSFER' | 'REFUND'
  program: string
  nim: string
  semester: number
  payer: 'MAHASISWA' | 'KIP' | null
  fee_type: FeeType | null
  golongan: number | null
  amount: number
  at: number
  refund_of: number | null
  receipt: string | null
  state: 'pending' | 'settled' | 'failed' | 'rejected' | 'info'
  tx: string | null
  error: string | null
  campus_state: 'pending' | 'notified' | 'none' | null
  fund_state: 'pending' | 'settled' | 'failed' | null
  memo: Record<string, unknown> | null
  flags: Flag[]
}

export type RefundView = {
  receipt: string
  program: string
  refundReceipt: string | null
  recipient: string
  amount: number | null
  amountHash: string | null
  salt?: string
  state: 'requested' | 'recording' | 'recorded' | 'failed'
  error: string | null
  onChain: 'NONE' | RefundState
  nim?: string
  semester?: number
  requestedAmount?: number
  requestedAt?: string
}

/** bank-gateway GET /receipts/:receipt: what a kwitansi of one payment needs (NIM and salts withheld when redacted). */
export type ReceiptDetail = {
  receipt: string
  program: string
  nim: string | null
  nimMasked: string
  semester: number
  payer: 'MAHASISWA' | 'KIP'
  feeType: FeeType
  golongan: number | null
  amount: number
  paidAt: number
  ref: string | null
  fundId: string | null
  chain: { bankAt: number; campusAt: number; feeType: FeeType | null }
  flags: Flag[]
  refund: {
    refundReceipt: string | null
    recipient: string
    amount: number
    at: number
    ref: string | null
    salt: string | null
    state: 'NONE' | RefundState
  } | null
  redacted: boolean
}

/** bank-gateway GET /audit: one row per receipt on-chain; NIM only where the auditor must follow up. */
export type AuditRow = {
  program: string
  receipt: string
  feeType: FeeType
  bankAt: number
  campusAt: number
  state: 'COCOK' | 'TIDAK DICATAT KAMPUS' | 'TANPA KONFIRMASI BANK'
  nim: string | null
  nimMasked: string | null
  semester: number | null
  payer: 'MAHASISWA' | 'KIP' | null
  amount: number | null
  paidAt: number | null
  kip: boolean
  fundId: string | null
  flags: Flag[]
  refund: { state: RefundState; amount: number | null; requestedAt: string | null } | null
  doubleCharged: boolean
  clean: boolean
}

const noGateway = async () => ({ ok: false as const, status: 503, error: (await getT())('errors.service.noGateway') })

/** bank-gateway (the partner bank's service): campus staff see their program, students their own rows. */
export function gatewayApi(user: PortalUser) {
  const g = config().bankGateway
  const t = g ? { url: g.url, secret: g.secret, aud: BANK_GATEWAY_AUDIENCE } : null
  const sim = !t && demoGatewaySim()
  const get = <T>(path: string, fallback?: () => Result<T>) =>
    t ? call<T>(t, user, 'GET', path) : sim && fallback ? Promise.resolve(fallback()) : noGateway()
  const post = <T>(path: string, body: unknown = {}) =>
    t ? call<T>(t, user, 'POST', path, body) : sim ? Promise.resolve(readOnlyDemoError<T>()) : noGateway()
  const ok = <T>(data: T): Result<T> => ({ ok: true, data })
  return {
    configured: t !== null || sim,
    settlements: () => get<Settlement[]>('/settlements', () => ok(demoSettlements(user))),
    refunds: () => get<RefundView[]>('/refunds', () => ok(demoRefunds(user))),
    refund: (receipt: string) =>
      get<RefundView>(`/refunds/${q(receipt)}`, () => {
        const found = demoRefunds(user).find(r => r.receipt.toLowerCase() === receipt.toLowerCase())
        return found ? ok(found) : { ok: false, status: 404, error: 'Refund simulasi tidak ditemukan' }
      }),
    requestRefund: (receipt: string, recipient: string) => post<RefundView>('/refunds', { receipt, recipient }),
    confirmRefund: (receipt: string, receivedHash: string, signature: string) =>
      post<RefundView>(`/refunds/${q(receipt)}/confirm`, { receivedHash, signature }),
    audit: () => get<AuditRow[]>('/audit', () => ok(demoAudit())),
    receipt: (receipt: string) => get<ReceiptDetail>(`/receipts/${q(receipt)}`, () => demoReceipt(receipt)),
    sync: () => post<{ cursor: number }>('/sync'),
  }
}

// ---- kip-service ----

export type Fund = {
  fund_id: string
  code: string
  name: string
  state: 'creating' | 'created' | 'failed'
  error: string | null
  created_at: string
}
export type DisbursementState = 'NONE' | 'AUTHORIZED' | 'SETTLED' | 'ACKNOWLEDGED' | 'DISPUTED' | 'CANCELLED'
export type Acknowledgement = 'ACKNOWLEDGED' | 'DISPUTED' | 'PENDING' | 'OVERDUE' | null
export type BatchSummary = {
  id: number
  fundId: string
  fundCode: string | null
  fundName: string | null
  semester: number
  createdAt: string
  counts: { total: number; eligible: number; held: number; authorized: number; paid: number; cancelled: number; failed: number }
}
export type BatchItem = {
  id: number
  nim: string
  program: string | null
  result: 'LULUS' | 'DITAHAN'
  reason: string
  wallet: string
  golongan: number
  allowance: number
  state: 'held' | 'eligible' | 'authorizing' | 'authorized' | 'cancelling' | 'cancelled' | 'paying' | 'paid' | 'failed'
  onChain: DisbursementState | null
  acknowledgement: Acknowledgement
  ackDueAt: number | null
  receipt: string | null
  cancelReason: string | null
  error: string | null
}
export type Batch = { id: number; fundId: string; semester: number; createdAt: string; items: BatchItem[] }
export type StudentDisbursement = {
  fundId: string
  fundCode: string | null
  fundName: string | null
  semester: number
  nim: string
  program: string | null
  nimHash: string
  wallet: string
  amount: number
  salt: string
  amountHash: string
  state: DisbursementState
  acknowledgement: Acknowledgement
  ackDueAt: number | null
  settledAt: number | null
  acknowledgedAt: number | null
  receipt: string | null
  transferSettlementId: number | null
  cancelReason: string | null
  nimSalt?: string | null
}

/** One funder's service (services/kip-service): its agency manages funds and batches; a student reads and acknowledges their own. */
export function fundApi(user: PortalUser, f: FundService) {
  const t = { url: f.url, secret: f.secret, aud: KIP_AUDIENCE }
  const sim = !f.url && demoFundsSim()
  const get = <T>(path: string, fallback?: () => Result<T>) =>
    sim && fallback ? Promise.resolve(fallback()) : call<T>(t, user, 'GET', path)
  const post = <T>(path: string, body: unknown = {}) =>
    sim ? Promise.resolve(readOnlyDemoError<T>()) : call<T>(t, user, 'POST', path, body)
  const ok = <T>(data: T): Result<T> => ({ ok: true, data })
  return {
    funder: f,
    funds: () => get<Fund[]>('/funds', () => ok(demoFunds(f.code))),
    createFund: (code: string, name: string) => post<Fund>('/funds', { code, name }),
    batches: () => get<BatchSummary[]>('/batches', () => ok(demoBatches(f.code))),
    batch: (id: number) => get<Batch>(`/batches/${id}`, () => ok(demoBatchDetail(f.code, id))),
    createBatch: (
      fundId: string,
      semester: number,
      students: { nim: string; wallet: string | null; golongan: number; allowance: number }[],
    ) => post<Batch>('/batches', { fundId, semester, students }),
    authorize: (id: number) => post<Batch>(`/batches/${id}/authorize`),
    disburse: (id: number) => post<Batch>(`/batches/${id}/disburse`),
    disbursements: () => get<StudentDisbursement[]>('/disbursements', () => ok(demoDisbursements(f.code, user))),
    acknowledge: (d: { fundId: string; semester: number; nim: string }, receivedHash: string, signature: string) =>
      post<{ state: DisbursementState }>(`/disbursements/${q(d.fundId)}/${d.semester}/${q(d.nim)}/acknowledge`, {
        receivedHash,
        signature,
      }),
  }
}

export const fundServices = () => (demoFundsSim() ? DEMO_FUNDERS : config().funds)
export const fundService = (code: string) => fundServices().find(f => f.code === code) ?? null

// ---- the partner bank's customer API (mock bank in the demo) ----

export type BankPayment = { id: number; program: string; nim: string; semester: number; amount: number; at: number; ref: string }
export type StatementLine = {
  id: number
  settlementId: number
  kind: 'PAYMENT' | 'TRANSFER' | 'REFUND'
  booked: number
  credited: number
  at: number
}

const noBank = async () => ({ ok: false as const, status: 503, error: (await getT())('errors.service.noBank') })

/**
 * What a student does at the bank itself: pay a virtual account, read their account statement. Called server-side with
 * the program and NIM from the session; the bank's customer API needs no service token.
 */
export function bankApi(user: PortalUser) {
  const base = config().bankUrl
  const sim = !base && demoBankSim()
  async function req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Result<T>> {
    if (!base) return sim ? readOnlyDemoError<T>() : noBank()
    try {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null
      if (!res.ok)
        return {
          ok: false,
          status: res.status,
          error: (await getT())('errors.service.bank', { detail: json?.error ?? String(res.status) }),
        }
      return { ok: true, data: json as T }
    } catch {
      return { ok: false, status: 503, error: (await getT())('errors.service.bankUnreachable') }
    }
  }
  const nim = user.nim ?? ''
  return {
    configured: base !== null || sim,
    pay: (feeType: FeeType, semester: number, golongan: number, amount: number) =>
      req<BankPayment>('POST', '/va/payments', { program: user.program, nim, semester, golongan, amount, feeType }),
    statement: () =>
      sim
        ? Promise.resolve<Result<StatementLine[]>>({ ok: true, data: demoStatement(nim) })
        : req<StatementLine[]>('GET', `/accounts/students/${q(nim)}/statement`),
  }
}

// ---- pddikti-attester ----

export type QueueItem = {
  feederId: number
  program: string
  semester: number
  count: number
  submittedAt: string
  registered: boolean
  step: 'wait-campus' | 'done' | 'reveal' | 'locked' | 'attest' | null
  status: Status | null
}
export type ProcessItem = {
  feederId: number
  program: string
  semester: number
  action: 'waiting' | 'done' | 'attested' | 'revealed' | 'skipped' | 'error'
  root?: string
  status?: string
  note?: string
}
export type Attestation = {
  id: number
  feeder_id: number
  program: string
  semester: number
  root: string
  count: number
  reason: string
  state: string
  attest_tx: string | null
  reveal_tx: string | null
  error: string | null
  created_at: string
}

const noAttester = async () => ({ ok: false as const, status: 503, error: (await getT())('errors.service.noAttester') })

export function attesterApi(user: PortalUser) {
  const a = config().attester
  const t = a ? { url: a.url, secret: a.secret, aud: ATTESTER_AUDIENCE } : null
  const sim = !t && demoAttesterSim()
  return {
    queue: () =>
      t
        ? call<QueueItem[]>(t, user, 'GET', '/queue')
        : sim
          ? Promise.resolve<Result<QueueItem[]>>({ ok: true, data: demoQueue() })
          : noAttester(),
    attestations: () =>
      t
        ? call<Attestation[]>(t, user, 'GET', '/attestations')
        : sim
          ? Promise.resolve<Result<Attestation[]>>({ ok: true, data: demoAttestations() })
          : noAttester(),
    process: () =>
      t ? call<ProcessItem[]>(t, user, 'POST', '/process', {}) : sim ? Promise.resolve(readOnlyDemoError<ProcessItem[]>()) : noAttester(),
  }
}

// ---- pemindai (web2 security scan; drives the ELISE scan engine) ----

export type ScanVerifyInit = {
  domain: string
  token: string
  verified: boolean
  dns_name: string
  dns_type: string
  dns_value: string
  file_url: string
  file_body: string
  instructions: string
}

export type ScanVerifyCheck = {
  domain: string
  verified: boolean
  method?: string
  dns_found: boolean
  file_found: boolean
  dns_error?: string
  file_error?: string
}

export type ScanTask = {
  id: string
  name?: string
  description?: string
  goal?: string
  status: string
  findings?: { critical: number; high: number; medium: number; low: number }
  created_at?: string
  tokens?: { input_tokens: number; output_tokens: number }
}

export type ScanAsset = {
  id: number
  type: string
  domain?: string
  root_domain?: string
  ip?: string
  port?: number
  record_value?: string | string[]
  app_name?: string
}

export type ScanActivity = {
  seq: number
  worker: string
  ts: string
  kind: string
  tool?: string
  is_error?: boolean
  summary: string
}

export type ScanScopeRow = { kind: string; net?: string; domain?: string; value?: string; raw?: string }

export type ScanFindingDetail = ScanFinding & { report?: string }

export type ScanModelTokens = {
  model: string
  calls: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
}

export type ScanGraphNode = { id: string; type: string; payload?: string; state: string; ts: string }
export type ScanGraphEdge = { src: string; dst: string; rel: string }

export type ScanInterceptRow = {
  id: number
  task_id?: string
  agent_name: string
  tool_name: string
  status: string
  reason: string
  decision_source?: string
  ts?: string
}

export type ScanRetest = {
  id: number
  finding_id: number
  status: 'pending' | 'running' | 'completed' | 'failed' | 'stopped'
  verdict: '' | 'reproduced' | 'fixed' | 'inconclusive'
  notes: string
  summary: string
  evidence: string
  error: string
  created_at: string
  finished_at: string | null
}

export type ScanFinding = {
  id: string
  finding_id?: string
  vulnclass: string
  name?: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  status: string
  summary: string
  evidence: string
  ts?: string
}

export const REMEDIATION_STATUSES = ['open', 'in_progress', 'ready_for_retest', 'verified_fixed', 'still_vulnerable'] as const
export type RemediationStatus = (typeof REMEDIATION_STATUSES)[number]

/** One fix-steps draft from services/ai-assistant (via the scanner), in one language. */
export type RemediationDraft = {
  title: string
  risk: string
  steps: { order: number; action: string; detail: string; example: { language: string; code: string } | null }[]
  verify: string
  retest: string
  references: { label: string; url: string }[]
  severity: ScanFinding['severity']
  priority: string
  deadlineDays: number
  family: string
  source: 'ai' | 'template'
  label: string
  locale: 'en' | 'id'
  note: string | null
  fingerprint: string
  cached: boolean
}

export type RemediationHistoryEntry = {
  at: string
  actor: string
  action: 'created' | 'status' | 'owner' | 'deadline' | 'notes' | 'draft' | 'retest_started' | 'retest_verdict'
  from?: string
  to?: string
  note?: string
}

/** A finding's remediation as the scanner keeps it. */
export type ScanRemediation = {
  scanId: string
  findingId: string
  severity: ScanFinding['severity']
  status: RemediationStatus
  owner: string
  /** YYYY-MM-DD */
  deadline: string
  deadlineSetBy: 'severity' | 'officer'
  overdue: boolean
  notes: string
  firstSeen: string
  updatedAt: string
  lastRetest: { id: number; verdict: string; at: string; summary: string } | null
  draftLocales: ('en' | 'id')[]
  draft: RemediationDraft | null
  history: RemediationHistoryEntry[]
}

export type RemediationPatch = { status?: RemediationStatus; owner?: string; deadline?: string | null; notes?: string }

const noScanner = async () => ({ ok: false as const, status: 503, error: (await getT())('errors.service.noScanner') })

/** pemindai (services/scanner): the web2 security-scan front door. Government-only. */
export function scannerApi(user: PortalUser) {
  const s = config().scanner
  const t = s ? { url: s.url, secret: s.secret, aud: SCANNER_AUDIENCE } : null
  const get = <T>(path: string) => (t ? call<T>(t, user, 'GET', path) : noScanner())
  const post = <T>(path: string, body: unknown = {}) => (t ? call<T>(t, user, 'POST', path, body) : noScanner())
  const patch = <T>(path: string, body: unknown) => (t ? call<T>(t, user, 'PATCH', path, body) : noScanner())
  return {
    configured: t !== null,
    verifyInit: (url: string) => post<ScanVerifyInit>('/verifikasi/init', { url }),
    verifyCheck: (urlOrDomain: string) => post<ScanVerifyCheck>('/verifikasi/cek', { url: urlOrDomain }),
    startScan: (input: { url: string; name?: string; mode: 'recon' | 'active' }) =>
      post<ScanTask>('/scan', { url: input.url, name: input.name ?? '', mode: input.mode }),
    scans: () => get<ScanTask[]>('/scan'),
    scan: (id: string) => get<ScanTask>(`/scan/${q(id)}`),
    findings: (id: string) => get<ScanFinding[]>(`/scan/${q(id)}/temuan`),
    assets: (id: string) => get<ScanAsset[]>(`/scan/${q(id)}/aset`),
    activity: (id: string) => get<ScanActivity[]>(`/scan/${q(id)}/aktivitas`),
    scope: (id: string) => get<ScanScopeRow[]>(`/scan/${q(id)}/lingkup`),
    tokens: (id: string) => get<ScanModelTokens[]>(`/scan/${q(id)}/token`),
    graph: (id: string) => get<{ nodes: ScanGraphNode[]; edges: ScanGraphEdge[] }>(`/scan/${q(id)}/graf`),
    intercept: (id: string) => get<ScanInterceptRow[]>(`/scan/${q(id)}/intercept`),
    findingDetail: (id: string, fid: string) => get<ScanFindingDetail>(`/scan/${q(id)}/temuan/${q(fid)}`),
    report: (id: string) => get<{ taskId: string; markdown: string }>(`/scan/${q(id)}/laporan`),
    chatStatus: (id: string) => get<{ running: boolean }>(`/scan/${q(id)}/chat-status`),
    broadcast: (id: string, message: string) => post<{ status?: string }>(`/scan/${q(id)}/broadcast`, { message }),
    retests: (id: string, fid: string) => get<ScanRetest[]>(`/scan/${q(id)}/temuan/${q(fid)}/retest`),
    startRetest: (id: string, fid: string, notes: string) =>
      post<{ retest: ScanRetest; created: boolean }>(`/scan/${q(id)}/temuan/${q(fid)}/retest`, { notes }),
    remediation: (id: string, locale: 'en' | 'id') => get<ScanRemediation[]>(`/scan/${q(id)}/remediation?locale=${locale}`),
    findingRemediation: (id: string, fid: string, locale: 'en' | 'id') =>
      get<ScanRemediation>(`/scan/${q(id)}/temuan/${q(fid)}/remediation?locale=${locale}`),
    updateRemediation: (id: string, fid: string, change: RemediationPatch, locale: 'en' | 'id') =>
      patch<ScanRemediation>(`/scan/${q(id)}/temuan/${q(fid)}/remediation?locale=${locale}`, change),
    draftRemediation: (id: string, fid: string, locale: 'en' | 'id', regenerate: boolean) =>
      post<{ draft: RemediationDraft; state: ScanRemediation }>(`/scan/${q(id)}/temuan/${q(fid)}/remediation/draft`, {
        locale,
        ...(regenerate ? { regenerate: true } : {}),
      }),
  }
}
