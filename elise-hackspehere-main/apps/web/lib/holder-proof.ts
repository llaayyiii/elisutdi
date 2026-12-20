// "Prove I'm the holder" on /mahasiswa/ijazah and /mahasiswa/ktm: reads the request a checker made (a pasted code, or
// the portal link its QR carries), and refuses it before anything is signed when it is expired, for a credential this
// student doesn't hold here, or names a different holder address than the one the credential is recorded to. The
// student's wallet then signs it with that context's key (diploma or card) in the browser. Pure, node-testable.
import {
  decodeHolderChallenge,
  type HolderChallenge,
  type HolderKind,
  holderChallengeProblem,
  holderVerifierLabel,
} from '@elise/credentials'
import type { Hex } from 'viem'

/** A credential the signed-in student holds, as the campus lists it, with the network it lives on. */
export type HeldCredential = { kind: HolderKind; id: number; holder: Hex; chainId: number; contract: Hex }

export type RefuseReason = 'unreadable' | 'notHeld' | 'holderChanged' | 'expired' | 'notYetValid'

export type ReadRequest =
  | { ok: true; challenge: HolderChallenge; credential: HeldCredential; who: { kind: 'site' | 'api'; name: string } }
  | { ok: false; reason: RefuseReason }

/** The request in `input` checked against what this student holds; `now` in unix seconds. */
export function readHolderRequest(input: string, held: readonly HeldCredential[], now: number): ReadRequest {
  let challenge: HolderChallenge
  try {
    challenge = decodeHolderChallenge(input)
  } catch {
    return { ok: false, reason: 'unreadable' }
  }
  const credential = held.find(
    c =>
      c.kind === challenge.kind &&
      c.id === challenge.credentialId &&
      c.chainId === challenge.chainId &&
      c.contract.toLowerCase() === challenge.contract.toLowerCase(),
  )
  if (!credential) return { ok: false, reason: 'notHeld' }
  const problem = holderChallengeProblem(
    challenge,
    {
      chainId: credential.chainId,
      contract: credential.contract,
      kind: credential.kind,
      credentialId: credential.id,
      holder: credential.holder,
    },
    now,
  )
  if (problem === 'holderChanged' || problem === 'expired' || problem === 'notYetValid') return { ok: false, reason: problem }
  if (problem) return { ok: false, reason: 'notHeld' }
  return { ok: true, challenge, credential, who: holderVerifierLabel(challenge.verifier) }
}

/** The request code a QR or link brought to the page (`?tantangan=`), or null. */
export function requestFromSearch(search: string): string | null {
  const v = new URLSearchParams(search).get('tantangan')
  return v?.trim() ? v.trim() : null
}
