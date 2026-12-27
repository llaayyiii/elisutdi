// Scholarship applications through each funder's own service (services/kip-service): application windows, a student's
// application with its optional supporting document, the campus's enrolment check (proof from the program's own
// campus-adapter), and the funder's decision. Every call carries the signed-in user's own short-lived token; the
// services decide again. Server only.
import { KIP_AUDIENCE, signServiceToken } from '@elise/service-auth'
import type { FundService } from './config.ts'
import { demoApplications, demoFundsSim, demoWindows, readOnlyDemoError } from './demo-mode.ts'
import { getT } from './i18n/server.ts'
import type { PortalUser } from './permissions.ts'
import { call, campusTarget, fundServices, type Result, subjectOf } from './services.ts'

export type ApplicationStatus = 'DIAJUKAN' | 'DIVERIFIKASI_KAMPUS' | 'DISETUJUI' | 'DITOLAK'
export const APPLICATION_STATUSES: ApplicationStatus[] = ['DIAJUKAN', 'DIVERIFIKASI_KAMPUS', 'DISETUJUI', 'DITOLAK']

export type ApplicationWindow = {
  id: number
  fundId: string
  fundCode: string | null
  fundName: string | null
  semester: number
  title: string
  criteria: string
  allowance: number
  golongan: number
  closesAt: number | null
  open: boolean
  state: 'open' | 'closed'
  batchId: number | null
  createdAt: string
  counts?: Record<ApplicationStatus, number>
}

export type Application = {
  id: number
  windowId: number
  fundId: string
  fundCode: string | null
  fundName: string | null
  semester: number
  windowTitle: string
  nim: string
  program: string
  statement: string | null
  document: { name: string; type: string; size: number; sha256: string } | null
  status: ApplicationStatus
  campus: { semester: number; by: string; at: string } | null
  decision: { by: string; at: string } | null
  rejection: { by: 'kampus' | 'pemberi'; reason: string } | null
  batchId: number | null
  itemId: number | null
  onChain: string | null
  error: string | null
  createdAt: string
  updatedAt: string
}

/** campus-adapter GET /enrolment/:nim: the student's record in the newest Terverifikasi report, with its proof. */
export type EnrolmentProof = {
  nim: string
  name: string
  status: 'aktif'
  semester: number
  record: { nim: string; salt: string; courseCode: string; credits: number; letterGrade: string; score: string; version: number }
  proof: string[]
}

export const MAX_SUPPORTING_BYTES = 2 * 1024 * 1024
export const STATEMENT_MIN = 20
export const STATEMENT_MAX = 2000

const q = encodeURIComponent

export function scholarshipApi(user: PortalUser, f: FundService) {
  const t = { url: f.url, secret: f.secret, aud: KIP_AUDIENCE }
  const sim = !f.url && demoFundsSim()
  const get = <T>(path: string, fallback?: () => Result<T>) =>
    sim && fallback ? Promise.resolve(fallback()) : call<T>(t, user, 'GET', path)
  const post = <T>(path: string, body: unknown = {}) =>
    sim ? Promise.resolve(readOnlyDemoError<T>()) : call<T>(t, user, 'POST', path, body)
  return {
    funder: f,
    windows: () => get<ApplicationWindow[]>('/windows', () => ({ ok: true, data: demoWindows(f.code) })),
    openWindow: (w: {
      fundId: string
      semester: number
      title: string
      criteria: string
      allowance: number
      golongan: number
      closesAt: number | null
    }) => post<ApplicationWindow>('/windows', w),
    closeWindow: (id: number) => post<ApplicationWindow>(`/windows/${id}/close`),
    applications: (windowId?: number) =>
      get<Application[]>(`/applications${windowId ? `?window=${windowId}` : ''}`, () => ({
        ok: true,
        data: demoApplications(f.code, user).filter(a => !windowId || a.windowId === windowId),
      })),
    apply: (windowId: number, statement: string, document?: { name: string; base64: string }) =>
      post<Application>(`/windows/${windowId}/applications`, { statement, ...(document ? { document } : {}) }),
    verify: (id: number, proof: EnrolmentProof) =>
      post<Application>(`/applications/${id}/campus`, {
        decision: 'verify',
        semester: proof.semester,
        record: proof.record,
        proof: proof.proof,
      }),
    campusReject: (id: number, reason: string) => post<Application>(`/applications/${id}/campus`, { decision: 'reject', reason }),
    approve: (id: number, wallet: string | null) => post<Application>(`/applications/${id}/approve`, { wallet }),
    reject: (id: number, reason: string) => post<Application>(`/applications/${id}/reject`, { reason }),
    /** The supporting document as the funder's service serves it, or null (not found, not allowed, unreachable). */
    async document(id: number): Promise<Response | null> {
      const token = signServiceToken(f.secret, { ...subjectOf(user), aud: KIP_AUDIENCE }, { ttlSec: 60 })
      try {
        const res = await fetch(`${f.url}/applications/${id}/document`, {
          headers: { authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(60_000),
        })
        return res.ok ? res : null
      } catch {
        return null
      }
    },
  }
}

/** Every funder's answer to `fn`, each tagged with its funder; failures are kept apart so a page can name them. */
export async function fromEveryFunder<T>(user: PortalUser, fn: (api: ReturnType<typeof scholarshipApi>) => Promise<Result<T[]>>) {
  const answers = await Promise.all(fundServices().map(async f => ({ funder: f, res: await fn(scholarshipApi(user, f)) })))
  return {
    items: answers.flatMap(a => (a.res.ok ? a.res.data.map(x => ({ ...x, funder: a.funder })) : [])),
    errors: answers.filter(a => !a.res.ok).map(a => `${a.funder.name}: ${a.res.ok ? '' : a.res.error}`),
  }
}

/** The enrolment proof from the admin's own campus-adapter (SIAKAD aktif + newest Terverifikasi report). */
export function enrolmentProof(user: PortalUser, nim: string): Promise<Result<EnrolmentProof>> {
  const target = campusTarget(user)
  if (!target) return getT().then(t => ({ ok: false as const, status: 503, error: t('errors.service.noCampus') }))
  return call<EnrolmentProof>(target, user, 'GET', `/enrolment/${q(nim)}`)
}
