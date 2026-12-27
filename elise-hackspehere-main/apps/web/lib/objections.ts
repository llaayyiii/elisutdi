// Student objections (keberatan) through the campus-adapter of the user's own program: the student's filing (signed in
// the browser, relayed by the campus), the campus's answers, and the list with on-chain state. Server only.
import { demoCampusSim, demoObjections, readOnlyDemoError } from './demo-mode.ts'
import type { PortalUser } from './permissions.ts'
import { call, campusTarget, type Result } from './services.ts'

export type ObjectionState = 'NONE' | 'FILED' | 'RESPONDED' | 'ESCALATED' | 'RESOLVED'
export type Outcome = 'DITERIMA' | 'DITOLAK'

export type ObjectionStep = {
  state: ObjectionState
  by: string
  actor: 'mahasiswa' | 'kampus' | 'lain'
  at: number
  dataHash: string
  text: string | null
  outcome: Outcome | null
  tx: string | null
}

/** campus-adapter GET /objections: one objection with its on-chain state and the text the campus holds. */
export type ObjectionView = {
  id: number
  nim: string | null
  semester: number
  courseCode: string | null
  courseName: string | null
  kind: number
  state: ObjectionState
  overdue: boolean
  student: string
  subject: string
  evidenceHash: string
  text: string | null
  document: string | null
  statementOk: boolean | null
  outcome: Outcome | null
  filedAt: number
  updatedAt: number
  fileTx: string | null
  trail: ObjectionStep[]
}

/** What the student's wallet signs (FileObjection), as the campus prepared it. */
export type ObjectionDraft = {
  domain: { chainId: number; verifyingContract: `0x${string}` }
  message: {
    student: `0x${string}`
    programId: `0x${string}`
    semesterId: number
    kind: number
    subject: `0x${string}`
    evidenceHash: `0x${string}`
    nonce: string
  }
  statementSalt: `0x${string}`
}

export type DraftResult = { ok: true; draft: ObjectionDraft } | { ok: false; message: string }

export type FilingInput = { semester: number; course: string; text: string; document?: string }

const noCampus = { ok: false as const, status: 503, error: 'Layanan kampus untuk prodi ini belum dikonfigurasi' }

export function objectionApi(user: PortalUser) {
  const t = campusTarget(user)
  const sim = !t && demoCampusSim(user.program)
  const get = <T>(path: string, fallback?: () => Result<T>): Promise<Result<T>> =>
    t ? call<T>(t, user, 'GET', path) : sim && fallback ? Promise.resolve(fallback()) : Promise.resolve(noCampus)
  const post = <T>(path: string, body: unknown): Promise<Result<T>> =>
    t ? call<T>(t, user, 'POST', path, body) : sim ? Promise.resolve(readOnlyDemoError<T>()) : Promise.resolve(noCampus)
  return {
    list: () => get<ObjectionView[]>('/objections', () => ({ ok: true, data: demoObjections(user) })),
    // `wallet` is always the objection address registered on the account (studentWallet), never from a form
    draft: (f: FilingInput, wallet: string) => post<ObjectionDraft>('/objections/draft', { ...f, wallet }),
    file: (f: FilingInput & { statementSalt: string; nonce: string; signature: string }, wallet: string) =>
      post<ObjectionView>('/objections', { ...f, wallet }),
    respond: (id: number, text: string) => post<ObjectionView>(`/objections/${id}/respond`, { text }),
    resolve: (id: number, outcome: Outcome, text: string) => post<ObjectionView>(`/objections/${id}/resolve`, { outcome, text }),
  }
}

export const OBJECTION_TEXT_MIN = 10
export const OBJECTION_TEXT_MAX = 2000
