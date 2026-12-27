// Governance as the portal shows it. Proposals, pauses and the current authority are read straight from the
// consortium chain (no key, no trust in any service); the reason texts come from the governance service's public
// registry and are hashed again here against the hash on-chain. Writes go to the governance service with the signed-in
// superadmin's token; the service holds the key and decides again.
import {
  attachReasons,
  callHash,
  type DecodedCall,
  decodeCall,
  type ExplanationCheck,
  explanationsFor,
  type GovernanceReport,
  isOpenProposal,
  type ProposalNames,
  type ProposalWithReason,
  type PublicRegistry,
  type PublishedExplanation,
  proposalFacts,
  readGovernance,
  type TemplateId,
  templateProposalExplanation,
  verifiedPrograms,
} from '@elise/chain'
import { AI_ASSISTANT_AUDIENCE, GOVERNANCE_AUDIENCE } from '@elise/service-auth'
import type { Hex } from 'viem'
import { consortium } from './chain.ts'
import { config, programName } from './config.ts'
import { demoGovernanceSim, demoGovernanceView, readOnlyDemoError } from './demo-mode.ts'
import { type Format, getT, type PlainKey, type T } from './i18n/index.ts'
import type { PortalUser } from './permissions.ts'
import { call, type Result } from './services.ts'

export type GovernanceView =
  | {
      ok: true
      report: GovernanceReport
      registryError: string | null
      delay: number
      /** each proposal's published plain-language explanation, checked against its on-chain call */
      explanations: Record<number, ExplanationCheck>
    }
  | { ok: false; error: string }

const asList = (v: unknown) => (Array.isArray(v) ? v : [])

/** The published reasons; never fails the page (a missing reason is shown as missing). */
async function publicRegistry(): Promise<{ registry: PublicRegistry | null; error: string | null }> {
  const t = await getT()
  const g = config().governance
  if (!g) return { registry: null, error: t('pemerintah.council.error.noRegistry') }
  try {
    const res = await fetch(`${g.url}/public/registry`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return { registry: null, error: t('pemerintah.council.error.registryStatus', { status: String(res.status) }) }
    const raw = (await res.json()) as Partial<PublicRegistry>
    const strings = (o: unknown, keys: string[]) =>
      !!o && typeof o === 'object' && keys.every(k => typeof (o as Record<string, unknown>)[k] === 'string')
    return {
      registry: {
        reasons: asList(raw.reasons).filter(r => strings(r, ['hash', 'reason'])),
        pauses: asList(raw.pauses).filter(p => strings(p, ['tx', 'reason'])),
        labels: raw.labels && typeof raw.labels === 'object' ? raw.labels : {},
        programs: asList(raw.programs).filter(p => strings(p, ['code', 'programId'])),
        explanations: asList(raw.explanations).filter(
          (e): e is PublishedExplanation =>
            strings(e, ['callHash', 'text']) && Number.isSafeInteger(e.proposal) && (e.origin === 'ai' || e.origin === 'templat'),
        ),
      },
      error: null,
    }
  } catch {
    return { registry: null, error: t('pemerintah.council.error.registryUnreachable') }
  }
}

/** Everything the governance pages show, from the chain, with the published reasons checked against it. */
export async function governanceView(): Promise<GovernanceView> {
  const t = await getT()
  const c = consortium()
  if (!c) return demoGovernanceSim() ? demoGovernanceView() : { ok: false, error: t('pemerintah.council.error.noChain') }
  try {
    const [snapshot, reg] = await Promise.all([readGovernance(c.conn.client, c.dep), publicRegistry()])
    return {
      ok: true,
      report: attachReasons(snapshot, reg.registry),
      registryError: reg.error,
      delay: snapshot.authority.council.delay,
      explanations: explanationsFor(snapshot.proposals, reg.registry?.explanations ?? []),
    }
  } catch (e) {
    return { ok: false, error: t('pemerintah.council.error.chainRead', { message: (e as Error).message.split('\n')[0] ?? '' }) }
  }
}

/** Open proposals that name `program` (e.g. a rotation of its key), for that campus's home page, with their title and
 * summary in the reader's language. */
export async function openProposalsFor(
  program: string,
  i18n: { t: T; f: Format },
): Promise<(ProposalWithReason & { text: { title: string; summary: string } })[]> {
  const v = await governanceView()
  if (!v.ok) return []
  return v.report.proposals
    .filter(p => isOpenProposal(p.state) && p.decoded.program === program)
    .map(p => ({ ...p, text: proposalText(v.report, p.decoded, i18n) }))
}

/** Writes through the governance service, as the signed-in superadmin. */
export function governanceApi(user: PortalUser) {
  const g = config().governance
  const sim = !g && demoGovernanceSim()
  const post = async <R>(path: string, body: unknown = {}): Promise<Result<R>> =>
    g
      ? call<R>({ ...g, aud: GOVERNANCE_AUDIENCE }, user, 'POST', path, body)
      : sim
        ? readOnlyDemoError<R>()
        : { ok: false as const, status: 503, error: (await getT())('pemerintah.council.error.noService') }
  return {
    propose: (input: { template: TemplateId; program?: string; newProgram?: string; account?: string; days?: number; reason: string }) =>
      post<{ id: number; tx: string; descriptionHash: string; target: Hex; data: Hex }>('/proposals', input),
    step: (id: number, action: 'approve' | 'revoke-approval' | 'execute' | 'cancel') =>
      post<{ id: number; tx: string; state: string | null; eta: number | null }>(`/proposals/${id}/${action}`),
    pause: (reason: string) => post<{ tx: string; until: number; reasonHash: string }>('/pause', { reason }),
    storeExplanation: (id: number, body: { text: string; origin: 'ai' | 'templat'; callHash: string }) =>
      post<{ proposal: number; origin: string }>(`/proposals/${id}/explanation`, body),
  }
}

/** Institution names from configuration: each program's "Kampus · Prodi", and the published names of addresses. */
export function proposalNames(labels: Record<string, string>): ProposalNames {
  const programs = Object.fromEntries(config().campuses.map(c => [c.program, programName(c.program)]))
  return { programs, addresses: { ...labels } }
}

/**
 * Writes the plain-language explanation of a new proposal, once: the AI service gets only the decoded call (target,
 * calldata, deployment, institution names), never the reason; without the AI service the same template is used. The
 * governance service stores it bound to keccak256(target ‖ data). Never fails the proposal: returns a note instead.
 */
export async function explainProposal(user: PortalUser, p: { id: number; target: Hex; data: Hex }): Promise<string | null> {
  const c = consortium()
  if (!c) return (await getT())('pemerintah.council.error.noChainNote')
  const reg = await publicRegistry()
  const names = proposalNames(reg.registry?.labels ?? {})
  // a program registered through the council is named by the code the governance service published (checked here)
  const onboarded = [...verifiedPrograms(reg.registry).values()].filter(code => !c.dep.programCodes.includes(code))
  const dep = { ...c.dep, programCodes: [...c.dep.programCodes, ...onboarded] }
  let text = templateProposalExplanation(proposalFacts(decodeCall(dep, p.target, p.data), names))
  let origin: 'ai' | 'templat' = 'templat'
  const ai = config().ai
  if (ai) {
    const r = await call<{ text: string; origin: 'ai' | 'templat' }>(
      { ...ai, aud: AI_ASSISTANT_AUDIENCE },
      user,
      'POST',
      '/governance/explain',
      {
        target: p.target,
        data: p.data,
        deployment: {
          council: dep.council,
          anchor: dep.anchor,
          sbt: dep.sbt,
          payments: dep.payments,
          fund: dep.fund,
          cards: dep.cards,
          programCodes: dep.programCodes,
        },
        names,
      },
    )
    if (r.ok) ({ text, origin } = r.data)
  }
  const stored = await governanceApi(user).storeExplanation(p.id, { text, origin, callHash: callHash(p.target, p.data) })
  return stored.ok ? null : stored.error
}

/** A name for an institutional address: the published label, a program's key, or none. */
export function nameOf(report: GovernanceReport, address: string, t: T): string | null {
  const a = address.toLowerCase()
  if (report.labels[a]) return report.labels[a] as string
  if (a === report.authority.council.address.toLowerCase()) return 'GovernanceCouncil'
  const p = report.authority.programs.find(x => x.issuer.toLowerCase() === a)
  if (!p) return null
  return p.program ? t('pemerintah.council.name.programKey', { program: p.program }) : t('pemerintah.council.name.programKeyUnknown')
}

const TEMPLATE_TITLE: Record<NonNullable<DecodedCall['template']>, PlainKey> = {
  registerProgram: 'pemerintah.governance.template.registerProgram.title',
  rotateIssuer: 'pemerintah.governance.template.rotateIssuer.title',
  suspendIssuer: 'pemerintah.governance.template.suspendIssuer.title',
  grantBank: 'pemerintah.governance.template.grantBank.title',
  revokeBank: 'pemerintah.governance.template.revokeBank.title',
  grantFunder: 'pemerintah.governance.template.grantFunder.title',
  revokeFunder: 'pemerintah.governance.template.revokeFunder.title',
  setCardMaxValidity: 'pemerintah.governance.template.setCardMaxValidity.title',
  unpause: 'pemerintah.governance.template.unpause.title',
  pauseUntil: 'pemerintah.governance.template.pauseUntil.title',
}

/** The decoder's argument names (Indonesian, from @elise/chain) in the reader's language; unknown names stay as they are. */
const ARG_NAME: Record<string, PlainKey> = {
  prodi: 'pemerintah.council.arg.prodi',
  'kunci kampus': 'pemerintah.council.arg.kunciKampus',
  'kunci baru': 'pemerintah.council.arg.kunciBaru',
  peran: 'pemerintah.council.arg.peran',
  alamat: 'pemerintah.council.arg.alamat',
  'masa berlaku maksimum': 'pemerintah.council.arg.masaBerlaku',
  'jeda sampai': 'pemerintah.council.arg.jedaSampai',
}
export const argName = (t: T, name: string) => (ARG_NAME[name] ? t(ARG_NAME[name] as PlainKey) : name)

/**
 * A decoded proposal's title and plain summary in the reader's language, built from the decoded call (template id and
 * arguments) rather than the decoder's Indonesian text; named addresses read "Name (0x…)". Unknown calls stay technical.
 */
export function proposalText(
  report: GovernanceReport,
  d: Pick<DecodedCall, 'contract' | 'fn' | 'template' | 'args' | 'summary'>,
  { t, f }: { t: T; f: Format },
): { title: string; summary: string } {
  const named = (v: string | undefined) => {
    if (!v) return '-'
    const name = nameOf(report, v, t)
    return name ? `${name} (${v})` : v
  }
  const arg = (i: number) => d.args[i]?.value ?? ''
  const program = (v: string) => (v.startsWith('0x') && v.length > 12 ? `${v.slice(0, 10)}…` : v)
  const title = d.template ? t(TEMPLATE_TITLE[d.template]) : null
  switch (d.template) {
    case 'registerProgram':
      return {
        title: title as string,
        summary: t('pemerintah.council.proposal.registerProgram', { program: program(arg(0)), issuer: named(arg(1)) }),
      }
    case 'rotateIssuer':
      return {
        title: title as string,
        summary: t('pemerintah.council.proposal.rotateIssuer', { program: program(arg(0)), account: named(arg(1)) }),
      }
    case 'suspendIssuer':
      return { title: title as string, summary: t('pemerintah.council.proposal.suspendIssuer', { program: program(arg(0)) }) }
    case 'grantBank':
    case 'revokeBank':
    case 'grantFunder':
    case 'revokeFunder':
      return { title: title as string, summary: t(`pemerintah.council.proposal.${d.template}`, { account: named(arg(1)) }) }
    case 'setCardMaxValidity': {
      const days = Number.parseFloat(arg(0))
      return {
        title: title as string,
        summary: t('pemerintah.council.proposal.setCardMaxValidity', {
          duration: Number.isFinite(days) ? f.duration(days * 86_400) : arg(0),
        }),
      }
    }
    case 'unpause':
      return { title: title as string, summary: t('pemerintah.council.proposal.unpause') }
    case 'pauseUntil':
      return { title: title as string, summary: t('pemerintah.council.proposal.pauseUntil', { date: f.dateTime(Number(arg(0))) }) }
  }
  if ((d.fn === 'grantRole' || d.fn === 'revokeRole') && d.args.length === 2) {
    const grant = d.fn === 'grantRole'
    const vars = { role: arg(0), contract: d.contract, account: named(arg(1)) }
    return {
      title: t(grant ? 'pemerintah.council.proposal.grantOtherTitle' : 'pemerintah.council.proposal.revokeOtherTitle', { role: arg(0) }),
      summary: t(grant ? 'pemerintah.council.proposal.grantOther' : 'pemerintah.council.proposal.revokeOther', vars),
    }
  }
  const outside = t('pemerintah.council.proposal.outsideTemplate')
  // a call that could not be decoded: its selector and target, never hidden
  if (d.fn.startsWith('0x'))
    return { title: outside, summary: t('pemerintah.council.proposal.rawCall', { selector: d.fn, contract: d.contract }) }
  return { title: outside, summary: d.summary }
}
