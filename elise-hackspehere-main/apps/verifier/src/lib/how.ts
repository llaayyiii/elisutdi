// "How this was checked": the same short list under every proof type, built from the verification's proof trail
// (@elise/credentials ProofTrail). The issuer signature or Merkle proof, the state proof and the block it was made at,
// the anchor on the public chain, the validator seals of that block, and whether the person presenting proved they hold
// it (holder proof). No checks are made here.
import type { HolderReason, ProofTrail, SealSummary } from '@elise/credentials'
import type { Mark } from './explain.ts'
import { createT, type Locale, type T } from './i18n.ts'

export type HowKind = 'ijazah' | 'ktm' | 'nilai' | 'kwitansi' | 'dokumen'
export type HowStep = { key: 'signature' | 'merkle' | 'hashes' | 'state' | 'anchor' | 'seal' | 'holder'; mark: Mark; text: string }
/**
 * The holder line: `linkOnly` until the presenter answers a challenge, then confirmed or the reason it failed;
 * `notApplicable` for grade proofs, which carry no holder address.
 */
export type HolderState =
  | { state: 'linkOnly' }
  | { state: 'confirmed' }
  | { state: 'failed'; reason: HolderReason | 'unreadable' }
  | { state: 'notApplicable' }
type Status = 'ok' | 'warn' | 'fail'

export type HowInput = {
  kind: HowKind
  /** null while the proofs are still running */
  trail: ProofTrail | null
  /** status of the result's `anchored` check; null when there is none */
  anchored: Status | null
  /** ijazah, ktm: the issuer signature against the key recorded on-chain */
  signature?: Status
  /** ijazah, nilai: the Merkle proofs */
  merkle?: Status
  /** kwitansi, dokumen: the fingerprints recomputed in the browser found a record */
  hashes?: Status
  /** what people call the public chain; null = "the public chain" */
  publicName: string | null
  /** ijazah, ktm: the holder proof; nilai: notApplicable; omitted = no line */
  holder?: HolderState
}

const names = (seal: Extract<SealSummary, { signers: unknown }>, t: T) => {
  const n = seal.signers.map(s => s.name)
  return n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} ${t('how.and')} ${n.at(-1)}`
}

function sealStep(seal: SealSummary | undefined, awaiting: boolean, t: T): HowStep {
  if (!seal || seal.state === 'unpinned') return { key: 'seal', mark: 'skip', text: t('how.seal.unpinned') }
  if (seal.state === 'notApplicable') return { key: 'seal', mark: 'skip', text: t('how.seal.na') }
  const vars = { count: seal.signers.length, total: seal.total, quorum: seal.quorum, names: names(seal, t) }
  if (seal.state === 'insufficient') return { key: 'seal', mark: 'warn', text: t('how.seal.insufficient', vars) }
  return { key: 'seal', mark: 'ok', text: t(awaiting ? 'how.seal.okAwaiting' : 'how.seal.ok', vars) }
}

/** The holder line of "How this was checked". */
export function holderStep(h: HolderState, t: T): HowStep {
  switch (h.state) {
    case 'confirmed':
      return { key: 'holder', mark: 'ok', text: t('how.holder.ok') }
    case 'failed':
      return { key: 'holder', mark: 'fail', text: t('how.holder.fail', { reason: t(`holder.reason.${h.reason}`) }) }
    case 'notApplicable':
      return { key: 'holder', mark: 'skip', text: t('how.holder.na') }
    default:
      return { key: 'holder', mark: 'skip', text: t('how.holder.linkOnly') }
  }
}

export function howChecked(input: HowInput, locale: Locale = 'en'): HowStep[] {
  const t = createT(locale)
  const steps = howCheckedChain(input, t)
  if (input.holder) steps.push(holderStep(input.holder, t))
  return steps
}

function howCheckedChain(input: HowInput, t: T): HowStep[] {
  const steps: HowStep[] = []
  const first = (key: HowStep['key'], status: Status | undefined, text: string) => {
    if (status) steps.push({ key, mark: status, text: status === 'fail' ? `${text}: ${t('how.failed').toLowerCase()}` : text })
  }
  if (input.kind === 'ijazah' || input.kind === 'ktm')
    first('signature', input.signature, t(input.kind === 'ijazah' ? 'how.signature.diploma' : 'how.signature.ktm'))
  if (input.kind === 'ijazah' || input.kind === 'nilai')
    first('merkle', input.merkle, t(input.kind === 'ijazah' ? 'how.merkle.diploma' : 'how.merkle.grade'))
  if (input.kind === 'kwitansi' || input.kind === 'dokumen')
    first('hashes', input.hashes, t(input.kind === 'kwitansi' ? 'how.hashes.kwitansi' : 'how.hashes.doc'))

  const trail = input.trail
  if (!trail) {
    steps.push({ key: 'state', mark: 'pending', text: t('how.state.checking') })
    return steps
  }
  const a = trail.anchored
  const s = trail.sealed
  const anchoredOk = input.anchored === 'ok' && a?.state === 'proven'
  const sealedHolds = s?.state === 'proven' && s.holds
  const network = input.publicName ?? t('anchor.publicChain')

  // the state proof, at the block that backs the result
  if (anchoredOk) steps.push({ key: 'state', mark: 'ok', text: t('how.state.ok', { block: String(a.blockNumber) }) })
  else if (input.anchored === 'fail' && a?.state === 'proven')
    steps.push({ key: 'state', mark: 'fail', text: t('how.state.fail', { block: String(a.blockNumber) }) })
  else if (sealedHolds) steps.push({ key: 'state', mark: 'ok', text: t('how.state.sealed', { block: String(s.blockNumber) }) })
  else if (a?.state === 'proven') steps.push({ key: 'state', mark: 'warn', text: t('how.state.notYet', { block: String(a.blockNumber) }) })
  else if (a?.state === 'unavailable') steps.push({ key: 'state', mark: 'warn', text: t('how.state.unavailable', { reason: a.reason }) })
  else steps.push({ key: 'state', mark: 'skip', text: t('how.state.none') })

  // the anchor on the public chain
  if (anchoredOk) steps.push({ key: 'anchor', mark: 'ok', text: t('how.anchor.ok', { block: String(a.blockNumber), network }) })
  else if (input.anchored === 'fail') steps.push({ key: 'anchor', mark: 'fail', text: t('how.anchor.fail', { network }) })
  else steps.push({ key: 'anchor', mark: 'warn', text: t('how.anchor.waiting', { network }) })

  // the validator seals of that block (the anchored one, or the sealed one that stands in for it)
  const seal = anchoredOk ? a.seal : sealedHolds ? s.seal : (s?.seal ?? (a?.state === 'proven' ? a.seal : a?.seal))
  steps.push(sealStep(seal, !anchoredOk && sealedHolds, t))
  return steps
}

/**
 * The subtitle of a "Verified — awaiting anchor" headline: the extra evidence line when the record holds at a block a
 * quorum of the pinned validators signed, else `fallback`.
 */
export function provisionalSubtitle(trail: ProofTrail | null | undefined, fallback: string, locale: Locale = 'en'): string {
  const s = trail?.sealed
  if (s?.state === 'proven' && s.holds && s.seal?.state === 'sealed')
    return createT(locale)('verdict.sealed.sub', { count: s.seal.signers.length, total: s.seal.total })
  return fallback
}
