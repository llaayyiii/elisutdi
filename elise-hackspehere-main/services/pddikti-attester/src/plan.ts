// Pure decisions of the attester queue (unit-tested without a chain).
import type { Hex } from 'viem'

export type FeederSubmission = { id: number; program: string; semester: number; count: number; submitted_at: string }
export type RoundView = { issuerSeal: Hex; authoritySeal: Hex; issuerRevealed: boolean; authorityRevealed: boolean }
/** Our stored seal that may still need revealing. */
export type PendingSeal = { issuer_seal: Hex; seal: Hex }

const ZERO = `0x${'0'.repeat(64)}`

/** Latest submission per program/semester (only that one is attested); older ones are superseded. */
export function latestPerSemester(subs: FeederSubmission[]) {
  const latest = new Map<string, FeederSubmission>()
  for (const s of subs) {
    const k = `${s.program}#${s.semester}`
    const cur = latest.get(k)
    if (!cur || s.id > cur.id) latest.set(k, s)
  }
  const keep = new Set([...latest.values()].map(s => s.id))
  return { latest: [...latest.values()].sort((a, b) => a.id - b.id), superseded: subs.filter(s => !keep.has(s.id)).map(s => s.id) }
}

/**
 * What to do for a program/semester given its on-chain round:
 * - wait-campus: no campus seal yet (the campus sends to Feeder before it commits)
 * - done: this round already has our reveal; a new campus commit opens the next one
 * - reveal: our seal is in this round but not revealed yet (e.g. crash after attestRoot)
 * - locked: the campus already revealed and we hold no seal we can open (lost salt): AcademicAnchor no longer
 *   accepts a new PDDikti seal in this round (it would let us copy the revealed campus root), so we wait for
 *   the campus to open a new round
 * - attest: seal the latest Feeder data for this round (also replaces a seal we can't open, while nobody revealed)
 */
export function nextStep(r: RoundView, pending: PendingSeal | undefined): 'wait-campus' | 'done' | 'reveal' | 'locked' | 'attest' {
  if (r.issuerSeal === ZERO) return 'wait-campus'
  if (r.authorityRevealed) return 'done'
  if (pending && pending.issuer_seal === r.issuerSeal && pending.seal === r.authoritySeal) return 'reveal'
  if (r.issuerRevealed) return 'locked'
  return 'attest'
}

export const reasonFor = (feederId: number) => `Pemeriksaan kiriman Neo Feeder #${feederId}`
