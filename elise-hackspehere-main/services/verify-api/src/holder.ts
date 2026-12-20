// Holder proofs for employers, stateless: POST /v1/holder/challenge hands out a challenge for the diploma or KTM in a
// package, tagged with HMAC-SHA256(secret, key id ‖ challenge) so this service needn't store nonces and a challenge
// works only for the API key that asked for it. POST /v1/verify with `holderProof` checks the tag, the challenge
// against the credential just verified (chain id, contract, credential, the holder address the checks proved, expiry)
// and the holder's EIP-712 signature; a confirmed nonce is refused again until it expires (one instance, in memory).
import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  apiVerifierName,
  checkHolderProof,
  decodeHolderChallenge,
  decodeHolderResponse,
  encodeHolderChallenge,
  type HolderChallenge,
  HolderCodeError,
  type HolderKind,
  type HolderReason,
  HolderReplayGuard,
  holderChallengeBytes,
  holderReasonText,
  holderTypedData,
  newHolderChallenge,
} from '@elise/credentials'
import type { Hex } from 'viem'
import type { Detected, VerifyResult } from './verify.ts'

/** What /v1/verify says about the holder (null for receipts, which have no holder). */
export type HolderOutcome = {
  confirmed: boolean
  code: 'confirmed' | HolderReason
  /** Indonesian, like the other texts of this API; `en` in English */
  reason: string
  en: string
}

export class HolderInputError extends Error {}

const outcome = (c: { confirmed: true } | { confirmed: false; reason: HolderReason }): HolderOutcome => ({
  confirmed: c.confirmed,
  code: c.confirmed ? 'confirmed' : c.reason,
  reason: holderReasonText(c, 'id'),
  en: holderReasonText(c, 'en'),
})

const KIND: Partial<Record<Detected['kind'], HolderKind>> = { ijazah: 'diploma', ktm: 'card' }
const idOf = (d: Detected) => (d.kind === 'ijazah' ? d.pkg.tokenId : d.kind === 'ktm' ? d.pkg.cardId : -1)
const holderOf = (r: VerifyResult): Hex | null => (r.kind === 'ijazah' || r.kind === 'ktm' ? r.holderAddress : null)

/** `{challenge, signature}` from a request body; `signature` is 0x… or the holder's ELISE-HR1 answer code. */
export function parseHolderProof(v: unknown): { challenge: string; signature: string } | null {
  if (v === undefined || v === null) return null
  const o = v as { challenge?: unknown; signature?: unknown }
  if (typeof o !== 'object' || typeof o.challenge !== 'string' || typeof o.signature !== 'string' || o.challenge.length > 1000)
    throw new HolderInputError('holderProof harus {"challenge": "ELISE-HC1.…", "signature": "0x… atau ELISE-HR1.…"}')
  return { challenge: o.challenge, signature: o.signature.trim() }
}

export function holderProofs(opts: {
  /** at least 32 bytes of secret; the MAC key is derived from it */
  secret: string
  chainId: number
  contracts: { ijazah: Hex | null; ktm: Hex | null }
  now?: () => number
}) {
  const key = createHmac('sha256', opts.secret).update('elise/holder-challenge/v1').digest()
  const clock = opts.now ?? (() => Math.floor(Date.now() / 1000))
  const guard = new HolderReplayGuard()
  const macOf = (keyId: string, ch: HolderChallenge): Hex =>
    `0x${createHmac('sha256', key).update(keyId).update('\0').update(holderChallengeBytes(ch)).digest().subarray(0, 16).toString('hex')}`
  const contractOf = (kind: HolderKind) => (kind === 'diploma' ? opts.contracts.ijazah : opts.contracts.ktm)

  return {
    /**
     * A tagged challenge for the credential in `d`, verified as `r`; null when it has no holder (not a diploma or KTM,
     * or it did not pass, so no holder is proven).
     */
    issue(caller: { keyId: string; org: string }, d: Detected, r: VerifyResult) {
      const kind = KIND[d.kind]
      const holder = holderOf(r)
      const contract = kind ? contractOf(kind) : null
      if (!kind || !holder || !contract) return null
      const base = newHolderChallenge({
        chainId: opts.chainId,
        contract,
        verifier: apiVerifierName(caller.org),
        kind,
        credentialId: idOf(d),
        holder,
        now: clock(),
      })
      const ch = { ...base, mac: macOf(caller.keyId, base) }
      const td = holderTypedData(ch)
      return {
        challenge: encodeHolderChallenge(ch),
        kind: d.kind,
        credentialId: ch.credentialId,
        holder: ch.holder,
        verifier: ch.verifier,
        issuedAt: new Date(ch.issuedAt * 1000).toISOString(),
        expiresAt: new Date(ch.expiresAt * 1000).toISOString(),
        // what the holder's wallet signs (eth_signTypedData_v4), integers as decimal strings
        typedData: {
          domain: td.domain,
          types: td.types,
          primaryType: td.primaryType,
          message: {
            ...td.message,
            credentialId: String(td.message.credentialId),
            issuedAt: String(td.message.issuedAt),
            expiresAt: String(td.message.expiresAt),
          },
        },
      }
    },

    /** The holder line of a /v1/verify response; `proof` is the parsed holderProof or null. */
    async check(
      caller: { keyId: string; org: string },
      d: Detected,
      r: VerifyResult,
      proof: { challenge: string; signature: string } | null,
    ): Promise<HolderOutcome | null> {
      const kind = KIND[d.kind]
      if (d.kind === 'kwitansi') return null
      if (!kind) return outcome({ confirmed: false, reason: 'notApplicable' })
      if (!proof) return outcome({ confirmed: false, reason: 'notRequested' })
      let ch: HolderChallenge
      let signature: Hex
      try {
        ch = decodeHolderChallenge(proof.challenge)
        if (proof.signature.includes('ELISE-HR1.')) {
          const answer = decodeHolderResponse(proof.signature)
          if (answer.nonce.toLowerCase() !== ch.nonce.toLowerCase()) return outcome({ confirmed: false, reason: 'unknownNonce' })
          signature = answer.signature
        } else signature = proof.signature as Hex
      } catch (e) {
        if (e instanceof HolderCodeError) return outcome({ confirmed: false, reason: 'malformed' })
        throw e
      }
      const { mac, ...bare } = ch
      const want = Buffer.from(macOf(caller.keyId, bare).slice(2), 'hex')
      if (!mac || !timingSafeEqual(Buffer.from(mac.slice(2), 'hex'), want)) return outcome({ confirmed: false, reason: 'badMac' })
      const contract = contractOf(kind)
      if (!contract) return outcome({ confirmed: false, reason: 'wrongContract' })
      const now = clock()
      const res = await checkHolderProof({
        challenge: ch,
        signature,
        expect: {
          chainId: opts.chainId,
          contract,
          kind,
          credentialId: idOf(d),
          holder: holderOf(r),
          verifier: apiVerifierName(caller.org),
        },
        now,
      })
      if (!res.confirmed) return outcome(res)
      if (!guard.use(ch.nonce, ch.expiresAt, now)) return outcome({ confirmed: false, reason: 'replayed' })
      return outcome({ confirmed: true })
    },
  }
}
