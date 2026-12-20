// Plain-language phase of a commit-reveal round (technically: both sides commit a seal, then reveal). Pure.
import type { Round } from './services.ts'

const ZERO = /^0x0{64}$/

export type Phase = 'none' | 'waiting-authority' | 'waiting-reveal' | 'campus-reveal' | 'closed'

export function roundPhase(r: Round): Phase {
  const issuer = !ZERO.test(r.issuerSeal)
  const authority = !ZERO.test(r.authoritySeal)
  if (!issuer) return 'none'
  if (r.issuerRevealed && r.authorityRevealed) return 'closed'
  if (!authority) return 'waiting-authority'
  if (!r.issuerRevealed) return 'campus-reveal'
  return 'waiting-reveal'
}

export const isOpen = (p: Phase) => p !== 'none' && p !== 'closed'
