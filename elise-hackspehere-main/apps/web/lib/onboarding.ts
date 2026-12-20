// Onboarding a new campus program, as the superadmin sees it: the council's "register a program" proposals and the
// programs on-chain (from the chain, named by the published codes), which of them the portal can reach (CAMPUS_SERVICES),
// and their admin accounts. Read-only; no secret ever appears here.
import { type GovernanceReport, isOpenProposal, type ProposalState } from '@elise/chain'
import { campusOf } from './config.ts'
import type { UserRow } from './db.ts'

export type OnboardingProgram = {
  code: string
  programId: string
  /** registered on-chain (with a key), suspended, or only proposed so far */
  chain: 'terdaftar' | 'dibekukan' | 'diusulkan'
  /** the campus key on-chain, or the one the open proposal names */
  issuer: string | null
  proposal: { id: number; state: ProposalState; eta: number | null } | null
  /** the portal has a campus-adapter for it (CAMPUS_SERVICES) */
  service: boolean
  admins: { login: string; name: string; active: boolean; waiting: boolean }[]
}

/** Every program on-chain or with a registration proposal (not cancelled), with its admin accounts. */
export function onboardingPrograms(report: GovernanceReport, admins: UserRow[], waiting: (userId: number) => boolean): OnboardingProgram[] {
  const out = new Map<string, OnboardingProgram>()
  const adminsOf = (code: string) =>
    admins
      .filter(a => a.program === code)
      .map(a => ({ login: a.login, name: a.name, active: a.active, waiting: a.active && waiting(a.id) }))
  for (const p of report.authority.programs) {
    if (!p.program) continue
    out.set(p.programId.toLowerCase(), {
      code: p.program,
      programId: p.programId,
      chain: p.suspended ? 'dibekukan' : 'terdaftar',
      issuer: p.suspended ? null : p.issuer,
      proposal: null,
      service: !!campusOf(p.program),
      admins: adminsOf(p.program),
    })
  }
  for (const p of report.proposals) {
    if (p.decoded.template !== 'registerProgram' || !p.decoded.program || !p.decoded.programId || p.state === 'CANCELLED') continue
    const key = p.decoded.programId.toLowerCase()
    const known = out.get(key)
    const proposal = { id: p.id, state: p.state, eta: p.eta }
    if (known) {
      if (!known.proposal || isOpenProposal(p.state)) known.proposal = proposal
      continue
    }
    out.set(key, {
      code: p.decoded.program,
      programId: p.decoded.programId,
      chain: 'diusulkan',
      issuer: p.decoded.args.find(a => a.kind === 'address')?.value ?? null,
      proposal,
      service: !!campusOf(p.decoded.program),
      admins: adminsOf(p.decoded.program),
    })
  }
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code))
}

/** Why a campus service check failed, as data the page words in its own language. */
export type HealthReason =
  | { kind: 'unconfigured' }
  | { kind: 'status'; status: number }
  | { kind: 'otherProgram'; program: string }
  | { kind: 'unreachable' }

/** What the campus-adapter of a configured program says about itself (GET /health, no token): its key address. */
export async function serviceHealth(
  code: string,
): Promise<{ ok: boolean; address: string | null; error: string | null; reason?: HealthReason }> {
  const c = campusOf(code)
  if (!c) return { ok: false, address: null, error: 'belum ada di CAMPUS_SERVICES portal', reason: { kind: 'unconfigured' } }
  try {
    const res = await fetch(`${c.url}/health`, { cache: 'no-store', signal: AbortSignal.timeout(3000) })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; address?: string; program?: string } | null
    if (!res.ok || !body?.ok)
      return { ok: false, address: null, error: `menjawab ${res.status}`, reason: { kind: 'status', status: res.status } }
    if (body.program && body.program !== code)
      return {
        ok: false,
        address: body.address ?? null,
        error: `melayani prodi lain (${body.program})`,
        reason: { kind: 'otherProgram', program: body.program },
      }
    return { ok: true, address: body.address ?? null, error: null }
  } catch {
    return { ok: false, address: null, error: 'tidak bisa dihubungi', reason: { kind: 'unreachable' } }
  }
}
