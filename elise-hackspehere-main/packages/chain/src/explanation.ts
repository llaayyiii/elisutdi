// Plain-language explanations of council proposals. services/ai-assistant writes one when a proposal is created, from
// the decoded calldata alone (contract, function, arguments, and the names of the institutions they affect); the
// proposer's free-text reason is never part of it. The governance service stores it once and publishes it next to the
// reasons. It is not on-chain, so what readers check is that it was written for exactly this proposal's call: the
// stored `callHash` must equal keccak256(target ‖ data) of the proposal the chain holds.
// Pure and browser-safe: the facts the model gets, and the template that stands in when there is no model.
import { concat, type Hex, keccak256 } from 'viem'
import type { DecodedCall, TemplateId } from './governance.ts'
import { TEMPLATES } from './governance.ts'

/** What an explanation is bound to: keccak256 of the proposal's target address and calldata, concatenated. */
export const callHash = (target: Hex, data: Hex): Hex => keccak256(concat([target, data]))

export type ExplanationOrigin = 'ai' | 'templat'

/** As the governance service publishes it (GET /public/registry → `explanations`). */
export type PublishedExplanation = { proposal: number; callHash: Hex; text: string; origin: ExplanationOrigin; createdAt: string }

/** The published explanation of one proposal and whether it was written for the call the chain holds; null when none. */
export type ExplanationCheck = { text: string; origin: ExplanationOrigin; matches: boolean } | null

export const EXPLANATION_LABEL: Record<ExplanationOrigin, string> = {
  ai: 'Penjelasan otomatis (AI) — rujukan utama tetap data usulan',
  templat: 'Penjelasan otomatis (templat) — rujukan utama tetap data usulan',
}

export const MIN_EXPLANATION_LENGTH = 20
export const MAX_EXPLANATION_LENGTH = 900

const sameHex = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The explanation published for proposal `p`, checked against its on-chain call. */
export function explanationOf(p: { id: number; target: Hex; data: Hex }, published: readonly PublishedExplanation[]): ExplanationCheck {
  const e = published.find(x => x.proposal === p.id)
  if (!e) return null
  return { text: e.text, origin: e.origin, matches: sameHex(e.callHash, callHash(p.target, p.data)) }
}

/** Every proposal's explanation, by proposal id. */
export const explanationsFor = (proposals: readonly { id: number; target: Hex; data: Hex }[], published: readonly PublishedExplanation[]) =>
  Object.fromEntries(proposals.map(p => [p.id, explanationOf(p, published)])) as Record<number, ExplanationCheck>

// ---- the facts an explanation may use ----

/** Names of institutions from configuration: program code → "Kampus · Prodi", address → institution. */
export type ProposalNames = { programs: Record<string, string>; addresses: Record<string, string> }

export type ProposalFacts = {
  template: TemplateId | null
  contract: string
  fn: string
  title: string
  /** what the template does, in the fixed words of TEMPLATES (empty outside the templates) */
  effect: string
  /** arguments in words: programs and addresses replaced by institution names where configuration has them */
  args: { name: string; value: string }[]
  /** the institutions the call names (programs, named addresses) */
  institutions: string[]
}

export const UNNAMED_ADDRESS = 'alamat tanpa nama lembaga (lihat data usulan)'

const nameOfAddress = (names: ProposalNames, a: string) =>
  Object.entries(names.addresses)
    .find(([k]) => sameHex(k, a))?.[1]
    ?.trim() || null

const wib = (unix: number) =>
  `${new Date(unix * 1000).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'long', timeStyle: 'short' })} WIB`

/** The decoded call in words, with institution names; nothing else (no reason, no proposer, no free text). */
export function proposalFacts(decoded: DecodedCall, names: ProposalNames): ProposalFacts {
  const institutions: string[] = []
  const args = decoded.args.flatMap(a => {
    if (a.kind === 'raw') return []
    if (a.kind === 'program') {
      const n = names.programs[a.value]?.trim() || a.value
      institutions.push(n)
      return [{ name: a.name, value: n }]
    }
    if (a.kind === 'address') {
      if (!/^0x[0-9a-fA-F]{40}$/.test(a.value)) return [{ name: a.name, value: a.value }]
      const n = nameOfAddress(names, a.value)
      if (n) institutions.push(n)
      return [{ name: a.name, value: n ?? UNNAMED_ADDRESS }]
    }
    if (a.kind === 'time') return [{ name: a.name, value: wib(Number(a.value)) }]
    return [{ name: a.name, value: a.value }]
  })
  return {
    template: decoded.template,
    contract: decoded.contract,
    fn: decoded.fn,
    title: decoded.title,
    effect: decoded.template ? TEMPLATES[decoded.template].description : '',
    args,
    institutions: [...new Set(institutions)],
  }
}

/** The explanation nobody has to trust: fixed sentences from the template and the decoded arguments. */
export function templateProposalExplanation(f: ProposalFacts): string {
  if (!f.template)
    return `Usulan ini memanggil fungsi ${f.fn} di ${f.contract}, yang bukan salah satu templat ELISE. Penjelasan otomatis tidak dibuat untuk panggilan di luar templat; periksa data usulan di detail teknis sebelum menyetujuinya.`
  const arg = (name: string) => f.args.find(a => a.name === name)?.value
  const detail: Record<TemplateId, string> = {
    registerProgram: ` ${arg('prodi')} dengan kunci kampus ${arg('kunci kampus')}`,
    rotateIssuer: ` untuk ${arg('prodi')}`,
    suspendIssuer: ` untuk ${arg('prodi')}`,
    grantBank: `: ${arg('alamat')}`,
    revokeBank: `: ${arg('alamat')}`,
    grantFunder: `: ${arg('alamat')}`,
    revokeFunder: `: ${arg('alamat')}`,
    setCardMaxValidity: ` menjadi ${arg('masa berlaku maksimum')}`,
    unpause: '',
    pauseUntil: ` sampai ${arg('jeda sampai')}`,
  }
  return `Usulan ini: ${f.title}${detail[f.template]}. ${f.effect} Perubahan baru berlaku setelah masa tunggu dewan selesai dan usulan dijalankan.`
}
