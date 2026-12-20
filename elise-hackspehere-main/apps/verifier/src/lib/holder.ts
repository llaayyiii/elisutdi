// "Confirm the holder" on a diploma or KTM result: the challenge this page issues, where it is kept until answered
// (sessionStorage of this tab, so only this page can accept an answer to it), and the check of the answer. The holder
// address is the one the result proved on-chain. No network, no React here, so node:test can load it.
import {
  checkHolderProof,
  decodeHolderResponse,
  type HolderChallenge,
  type HolderExpectation,
  type HolderStore,
  holderChallengeBook,
  memoryHolderStore,
  newHolderChallenge,
} from '@elise/credentials'
import type { HolderState } from './how.ts'

export type HolderKindView = 'ijazah' | 'ktm'

const STORE_KEY = 'elise-verifier-holder-requests'
let fallback: HolderStore | null = null

/** sessionStorage of this tab; an in-memory store when the browser refuses storage. */
export function sessionHolderStore(): HolderStore {
  try {
    const s = window.sessionStorage
    s.getItem(STORE_KEY)
    return { read: () => s.getItem(STORE_KEY), write: v => s.setItem(STORE_KEY, v) }
  } catch {
    fallback ??= memoryHolderStore()
    return fallback
  }
}

/** What the challenge's QR code holds: a link to the student's page in the portal when it is known, else the code. */
export const challengeQrText = (portalUrl: string | null, kind: HolderKindView, code: string) =>
  portalUrl ? `${portalUrl}/mahasiswa/${kind}?tantangan=${encodeURIComponent(code)}` : code

export const nowSec = () => Math.floor(Date.now() / 1000)

/** A new challenge for this credential, kept in `store` until it is answered or expires. */
export function issueChallenge(store: HolderStore, e: Required<HolderExpectation> & { holder: `0x${string}` }, now = nowSec()) {
  const ch = newHolderChallenge({ ...e, now })
  holderChallengeBook(store).issue(ch, now)
  return ch
}

/**
 * Checks a pasted or scanned answer: it must be for a challenge issued here (and not answered before), still open,
 * for this credential and holder, and signed by the holder address.
 */
export async function checkAnswer(
  store: HolderStore,
  input: string,
  expect: Required<HolderExpectation>,
  now = nowSec(),
): Promise<HolderState> {
  let answer: ReturnType<typeof decodeHolderResponse>
  try {
    answer = decodeHolderResponse(input)
  } catch {
    return { state: 'failed', reason: 'unreadable' }
  }
  const book = holderChallengeBook(store)
  const found = book.find(answer.nonce, now)
  if ('reason' in found) return { state: 'failed', reason: found.reason }
  const challenge: HolderChallenge = found.challenge
  const res = await checkHolderProof({ challenge, signature: answer.signature, expect, now })
  if (!res.confirmed) return { state: 'failed', reason: res.reason }
  book.use(challenge, now)
  return { state: 'confirmed' }
}
