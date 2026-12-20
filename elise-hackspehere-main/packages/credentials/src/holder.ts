// Holder binding: "prove you're the holder". A diploma or KTM link is a bearer token; this challenge–response shows the
// person presenting it controls the holder address recorded on-chain (the student's `diploma` or `card` context
// address since wave 2A).
//
// 1. The verifier (the public verifier page, or verify-api for an employer) makes a challenge: who asks (`verifier`, an
//    origin such as https://verify.utdi.me or `api:<organisation>`), the credential (kind + SBT token id / card id),
//    the holder address it proved on-chain, a random 128-bit nonce, issuedAt and expiresAt (5 minutes).
// 2. The student's wallet signs it as EIP-712 typed data (domain "ELISE holder proof", the consortium chain id and the
//    credential's contract), with the key of that context, so the wallet shows readable content.
// 3. The verifier recovers the signer against its own chain id and contract, and requires signer = the holder it
//    proved, the nonce of a challenge it issued (kept in the page, or HMAC-tagged by verify-api), not expired, not used.
//
// Codes are short and copyable: a fixed binary layout in base64url behind a prefix. Pure and browser-safe, no keys.
import { getAddress, type Hex, hexToBytes, isAddress, isHex, recoverTypedDataAddress, toHex } from 'viem'
import { fromBase64Url, toBase64Url } from './base64url.ts'
import type { Locale } from './labels.ts'

export const HOLDER_PROOF_NAME = 'ELISE holder proof'
export const HOLDER_PROOF_VERSION = '1'
/** How long a challenge can be answered. */
export const HOLDER_CHALLENGE_TTL_SEC = 300
/** Longest validity a challenge may claim, and how far ahead of this clock its issuedAt may be. */
const MAX_TTL_SEC = 600
const CLOCK_SKEW_SEC = 60
export const HOLDER_VERIFIER_MAX = 120

export const HOLDER_KINDS = ['diploma', 'card'] as const
export type HolderKind = (typeof HOLDER_KINDS)[number]
const KIND_CODE: Record<HolderKind, number> = { diploma: 1, card: 2 }

export type HolderChallenge = {
  chainId: number
  /** DiplomaSBT for a diploma, StudentCardRegistry for a KTM */
  contract: Hex
  /** who asks: an origin (https://verify.utdi.me) or `api:<organisation>` for verify-api */
  verifier: string
  kind: HolderKind
  /** SBT token id or KTM card id */
  credentialId: number
  /** the holder address the verifier proved on-chain */
  holder: Hex
  /** 16 random bytes */
  nonce: Hex
  issuedAt: number
  expiresAt: number
  /** verify-api only: HMAC tag binding the challenge to the server and the API key that asked for it */
  mac?: Hex
}

export const holderProofDomain = (chainId: number, contract: Hex) =>
  ({ name: HOLDER_PROOF_NAME, version: HOLDER_PROOF_VERSION, chainId, verifyingContract: contract }) as const

export const HOLDER_PROOF_TYPES = {
  HolderProof: [
    { name: 'verifier', type: 'string' },
    { name: 'credential', type: 'string' },
    { name: 'credentialId', type: 'uint256' },
    { name: 'holder', type: 'address' },
    { name: 'nonce', type: 'bytes16' },
    { name: 'issuedAt', type: 'uint64' },
    { name: 'expiresAt', type: 'uint64' },
  ],
} as const

/** What the holder's wallet signs. `domain` is the verifier's own network (chain id, contract), not the challenge's. */
export const holderTypedData = (ch: HolderChallenge, domain: { chainId: number; contract: Hex } = ch) =>
  ({
    domain: holderProofDomain(domain.chainId, domain.contract),
    types: HOLDER_PROOF_TYPES,
    primaryType: 'HolderProof',
    message: {
      verifier: ch.verifier,
      credential: ch.kind,
      credentialId: BigInt(ch.credentialId),
      holder: ch.holder,
      nonce: ch.nonce,
      issuedAt: BigInt(ch.issuedAt),
      expiresAt: BigInt(ch.expiresAt),
    },
  }) as const

export class HolderCodeError extends Error {}

const randomNonce = (): Hex => toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)))

/** A fresh challenge. `now` in unix seconds. */
export function newHolderChallenge(opts: {
  chainId: number
  contract: Hex
  verifier: string
  kind: HolderKind
  credentialId: number
  holder: Hex
  now: number
  ttl?: number
  nonce?: Hex
}): HolderChallenge {
  const ttl = opts.ttl ?? HOLDER_CHALLENGE_TTL_SEC
  const ch: HolderChallenge = {
    chainId: opts.chainId,
    contract: getAddress(opts.contract),
    verifier: opts.verifier,
    kind: opts.kind,
    credentialId: opts.credentialId,
    holder: getAddress(opts.holder),
    nonce: opts.nonce ?? randomNonce(),
    issuedAt: Math.floor(opts.now),
    expiresAt: Math.floor(opts.now) + ttl,
  }
  validate(ch)
  return ch
}

function validate(ch: HolderChallenge) {
  const bad = (what: string) => {
    throw new HolderCodeError(`Kode pemegang tidak valid: ${what}`)
  }
  if (!Number.isSafeInteger(ch.chainId) || ch.chainId <= 0) bad('chainId')
  if (!isAddress(ch.contract, { strict: false })) bad('contract')
  if (!isAddress(ch.holder, { strict: false })) bad('holder')
  if (!HOLDER_KINDS.includes(ch.kind)) bad('kind')
  if (!Number.isSafeInteger(ch.credentialId) || ch.credentialId < 0) bad('credentialId')
  if (!isHex(ch.nonce) || ch.nonce.length !== 34) bad('nonce')
  const v = new TextEncoder().encode(ch.verifier)
  if (!ch.verifier.trim() || v.length > HOLDER_VERIFIER_MAX || /[\p{Cc}\p{Cf}]/u.test(ch.verifier)) bad('verifier')
  if (!Number.isSafeInteger(ch.issuedAt) || !Number.isSafeInteger(ch.expiresAt) || ch.issuedAt <= 0) bad('time')
  if (ch.expiresAt <= ch.issuedAt || ch.expiresAt - ch.issuedAt > MAX_TTL_SEC) bad('validity')
  if (ch.mac !== undefined && (!isHex(ch.mac) || ch.mac.length !== 34)) bad('mac')
}

export const HOLDER_CHALLENGE_PREFIX = 'ELISE-HC1.'
export const HOLDER_RESPONSE_PREFIX = 'ELISE-HR1.'

const u64 = (n: number) => {
  const b = new Uint8Array(8)
  new DataView(b.buffer).setBigUint64(0, BigInt(n))
  return b
}
const readU64 = (b: Uint8Array, at: number) => {
  const n = new DataView(b.buffer, b.byteOffset).getBigUint64(at)
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new HolderCodeError('Kode pemegang tidak valid: angka terlalu besar')
  return Number(n)
}

/** The challenge's bytes without the MAC: what verify-api tags. */
export function holderChallengeBytes(ch: HolderChallenge): Uint8Array {
  validate(ch)
  const verifier = new TextEncoder().encode(ch.verifier)
  const parts = [
    Uint8Array.of(1, KIND_CODE[ch.kind]),
    u64(ch.chainId),
    hexToBytes(ch.contract),
    u64(ch.credentialId),
    hexToBytes(ch.holder),
    hexToBytes(ch.nonce),
    u64(ch.issuedAt),
    u64(ch.expiresAt),
    Uint8Array.of(verifier.length),
    verifier,
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** `ELISE-HC1.<base64url>`: about 150 characters (170 with verify-api's tag). */
export function encodeHolderChallenge(ch: HolderChallenge): string {
  const body = holderChallengeBytes(ch)
  const mac = ch.mac ? hexToBytes(ch.mac) : new Uint8Array()
  const all = new Uint8Array(body.length + mac.length)
  all.set(body)
  all.set(mac, body.length)
  return HOLDER_CHALLENGE_PREFIX + toBase64Url(all)
}

const FIXED = 2 + 8 + 20 + 8 + 20 + 16 + 8 + 8 + 1

/**
 * Finds a code in what was pasted or scanned: the bare code, or a link carrying it (`?tantangan=…`, `#…`), with
 * whitespace and line breaks from copying removed.
 */
export function holderCodeIn(input: string, prefix: string): string | null {
  const s = input.replace(/\s+/g, '')
  const i = s.indexOf(prefix)
  if (i < 0) return null
  const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i + prefix.length))
  return m ? prefix + m[0] : null
}

export function decodeHolderChallenge(input: string): HolderChallenge {
  const code = holderCodeIn(input, HOLDER_CHALLENGE_PREFIX)
  if (!code) throw new HolderCodeError('Bukan kode permintaan pemegang ELISE')
  let b: Uint8Array
  try {
    b = fromBase64Url(code.slice(HOLDER_CHALLENGE_PREFIX.length))
  } catch {
    throw new HolderCodeError('Kode permintaan pemegang terpotong atau rusak')
  }
  if (b.length < FIXED + 1 || b[0] !== 1) throw new HolderCodeError('Kode permintaan pemegang terpotong atau rusak')
  const kind = HOLDER_KINDS.find(k => KIND_CODE[k] === b[1])
  if (!kind) throw new HolderCodeError('Kode permintaan pemegang terpotong atau rusak')
  const len = b[FIXED - 1] as number
  const rest = b.length - FIXED - len
  if (len === 0 || (rest !== 0 && rest !== 16)) throw new HolderCodeError('Kode permintaan pemegang terpotong atau rusak')
  let verifier: string
  try {
    verifier = new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(FIXED, FIXED + len))
  } catch {
    throw new HolderCodeError('Kode permintaan pemegang terpotong atau rusak')
  }
  const ch: HolderChallenge = {
    kind,
    chainId: readU64(b, 2),
    contract: getAddress(toHex(b.subarray(10, 30))),
    credentialId: readU64(b, 30),
    holder: getAddress(toHex(b.subarray(38, 58))),
    nonce: toHex(b.subarray(58, 74)),
    issuedAt: readU64(b, 74),
    expiresAt: readU64(b, 82),
    verifier,
    ...(rest ? { mac: toHex(b.subarray(FIXED + len)) } : {}),
  }
  validate(ch)
  return ch
}

export type HolderResponse = { nonce: Hex; signature: Hex }

/** `ELISE-HR1.<base64url(nonce ‖ signature)>`: 118 characters. */
export function encodeHolderResponse(r: HolderResponse): string {
  if (!isHex(r.nonce) || r.nonce.length !== 34) throw new HolderCodeError('Kode jawaban tidak valid: nonce')
  if (!isHex(r.signature) || r.signature.length !== 132) throw new HolderCodeError('Kode jawaban tidak valid: tanda tangan')
  const out = new Uint8Array(81)
  out.set(hexToBytes(r.nonce))
  out.set(hexToBytes(r.signature), 16)
  return HOLDER_RESPONSE_PREFIX + toBase64Url(out)
}

export function decodeHolderResponse(input: string): HolderResponse {
  const code = holderCodeIn(input, HOLDER_RESPONSE_PREFIX)
  if (!code) throw new HolderCodeError('Bukan kode jawaban pemegang ELISE')
  let b: Uint8Array
  try {
    b = fromBase64Url(code.slice(HOLDER_RESPONSE_PREFIX.length))
  } catch {
    throw new HolderCodeError('Kode jawaban pemegang terpotong atau rusak')
  }
  if (b.length !== 81) throw new HolderCodeError('Kode jawaban pemegang terpotong atau rusak')
  return { nonce: toHex(b.subarray(0, 16)), signature: toHex(b.subarray(16)) }
}

/** Why a holder proof does not confirm the holder. */
export type HolderReason =
  | 'notRequested'
  | 'notApplicable'
  | 'notHeld'
  | 'malformed'
  | 'wrongChain'
  | 'wrongContract'
  | 'wrongVerifier'
  | 'wrongCredential'
  | 'holderChanged'
  | 'notYetValid'
  | 'expired'
  | 'unknownNonce'
  | 'replayed'
  | 'badMac'
  | 'wrongSigner'

export type HolderCheck = { confirmed: true; signer: Hex } | { confirmed: false; reason: HolderReason; signer?: Hex }

/** What the verifier itself knows: its network, who it is, and the credential and holder it proved. */
export type HolderExpectation = {
  chainId: number
  contract: Hex
  kind: HolderKind
  credentialId: number
  /** the holder address proven on-chain; null when the credential has no proven holder (then nothing confirms) */
  holder: Hex | null
  /** the verifier's own name in challenges; omitted = not checked (verify-api checks its MAC instead) */
  verifier?: string
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Whether the challenge is the one this verifier would have made for this credential (network, verifier, credential,
 * holder) and is still open. Null when it is.
 */
export function holderChallengeProblem(ch: HolderChallenge, expect: HolderExpectation, now: number): HolderReason | null {
  if (ch.chainId !== expect.chainId) return 'wrongChain'
  if (!same(ch.contract, expect.contract)) return 'wrongContract'
  if (expect.verifier !== undefined && ch.verifier !== expect.verifier) return 'wrongVerifier'
  if (ch.kind !== expect.kind || ch.credentialId !== expect.credentialId) return 'wrongCredential'
  if (!expect.holder) return 'notHeld'
  if (!same(ch.holder, expect.holder)) return 'holderChanged'
  if (ch.issuedAt > now + CLOCK_SKEW_SEC) return 'notYetValid'
  if (now > ch.expiresAt) return 'expired'
  return null
}

/**
 * Checks a holder's answer to a challenge. The signature is recovered over the typed data with the verifier's own
 * chain id and contract, so an answer signed for another network or contract never recovers the holder. Nonce
 * issuance and reuse are the caller's (HolderChallengeBook, or verify-api's MAC and replay set).
 */
export async function checkHolderProof(opts: {
  challenge: HolderChallenge
  signature: Hex
  expect: HolderExpectation
  now: number
}): Promise<HolderCheck> {
  const { challenge: ch, expect } = opts
  const problem = holderChallengeProblem(ch, expect, opts.now)
  if (problem) return { confirmed: false, reason: problem }
  if (!isHex(opts.signature) || opts.signature.length !== 132) return { confirmed: false, reason: 'malformed' }
  let signer: Hex
  try {
    signer = await recoverTypedDataAddress({ ...holderTypedData(ch, expect), signature: opts.signature })
  } catch {
    return { confirmed: false, reason: 'malformed' }
  }
  if (!expect.holder || !same(signer, expect.holder)) return { confirmed: false, reason: 'wrongSigner', signer }
  return { confirmed: true, signer }
}

/** Storage for the challenges a verifier page issued (sessionStorage in a browser, a Map in tests). */
export type HolderStore = { read(): string | null; write(value: string): void }

export const memoryHolderStore = (): HolderStore => {
  let v: string | null = null
  return {
    read: () => v,
    write: x => {
      v = x
    },
  }
}

type BookState = { open: Record<string, string>; used: Record<string, number> }

/**
 * The challenges one verifier issued, by nonce, and the nonces already answered (kept until they expire), so an
 * answer is accepted once and only for a challenge made here.
 */
export function holderChallengeBook(store: HolderStore) {
  const load = (now: number): BookState => {
    let s: BookState = { open: {}, used: {} }
    try {
      const raw = JSON.parse(store.read() ?? '{}') as Partial<BookState>
      s = { open: raw.open ?? {}, used: raw.used ?? {} }
    } catch {}
    for (const [n, exp] of Object.entries(s.used)) if (exp < now - CLOCK_SKEW_SEC) delete s.used[n]
    for (const [n, code] of Object.entries(s.open)) {
      try {
        if (decodeHolderChallenge(code).expiresAt < now - CLOCK_SKEW_SEC) delete s.open[n]
      } catch {
        delete s.open[n]
      }
    }
    return s
  }
  const save = (s: BookState) => {
    try {
      store.write(JSON.stringify(s))
    } catch {}
  }
  return {
    issue(ch: HolderChallenge, now: number) {
      const s = load(now)
      s.open[ch.nonce.toLowerCase()] = encodeHolderChallenge(ch)
      save(s)
    },
    /** The challenge with this nonce, or why there is none. */
    find(nonce: Hex, now: number): { challenge: HolderChallenge } | { reason: 'unknownNonce' | 'replayed' } {
      const s = load(now)
      const k = nonce.toLowerCase()
      if (s.used[k] !== undefined) return { reason: 'replayed' }
      const code = s.open[k]
      return code ? { challenge: decodeHolderChallenge(code) } : { reason: 'unknownNonce' }
    },
    /** The answer to this nonce was accepted: never again. */
    use(ch: HolderChallenge, now: number) {
      const s = load(now)
      const k = ch.nonce.toLowerCase()
      delete s.open[k]
      s.used[k] = ch.expiresAt
      save(s)
    },
  }
}

/** Nonces already answered, until they expire (verify-api; one instance, in memory). */
export class HolderReplayGuard {
  private readonly seen = new Map<string, number>()
  /** false when the nonce was already used; otherwise records it */
  use(nonce: Hex, expiresAt: number, now: number): boolean {
    for (const [n, exp] of this.seen) if (exp < now - CLOCK_SKEW_SEC) this.seen.delete(n)
    const k = nonce.toLowerCase()
    if (this.seen.has(k)) return false
    this.seen.set(k, expiresAt)
    return true
  }
}

/** How the verifier names itself: the page's origin, or `api:<organisation>` for verify-api. */
export function apiVerifierName(organisation: string): string {
  let name = `api:${organisation.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()}`
  const enc = new TextEncoder()
  while (enc.encode(name).length > HOLDER_VERIFIER_MAX) name = [...name].slice(0, -1).join('')
  return name
}

/** Who is asking, for people: the host of an origin, or the organisation behind an API key. */
export function holderVerifierLabel(verifier: string): { kind: 'site' | 'api'; name: string } {
  if (verifier.startsWith('api:')) return { kind: 'api', name: verifier.slice(4) }
  try {
    return { kind: 'site', name: new URL(verifier).host || verifier }
  } catch {
    return { kind: 'site', name: verifier }
  }
}

const REASON: Record<HolderReason, [string, string]> = {
  notRequested: ['Pemegang tidak dikonfirmasi (hanya tautan)', 'Holder not confirmed (link only)'],
  notApplicable: ['Bukti nilai tidak terikat ke pemegang', "Grade proofs aren't tied to a holder"],
  notHeld: [
    'Kredensial ini tidak punya pemegang yang terbukti (tidak lolos pemeriksaan)',
    'This credential has no proven holder (it did not pass the check)',
  ],
  malformed: ['Kode permintaan atau tanda tangan rusak', 'The request code or the signature is damaged'],
  wrongChain: ['Permintaan dibuat untuk jaringan lain', 'The request was made for another network'],
  wrongContract: ['Permintaan dibuat untuk kontrak lain', 'The request was made for another contract'],
  wrongVerifier: ['Permintaan dibuat oleh pemeriksa lain', 'The request was made by another verifier'],
  wrongCredential: ['Permintaan dibuat untuk kredensial lain', 'The request was made for another credential'],
  holderChanged: [
    'Permintaan menyebut alamat pemegang yang bukan pemegang tercatat',
    'The request names an address that is not the recorded holder',
  ],
  notYetValid: ['Waktu permintaan di masa depan; periksa jam perangkat', 'The request is dated in the future; check the device clock'],
  expired: ['Permintaan sudah kedaluwarsa (berlaku 5 menit); buat yang baru', 'The request expired (valid for 5 minutes); make a new one'],
  unknownNonce: ['Jawaban ini bukan untuk permintaan yang dibuat di sini', 'This answer is not for a request made here'],
  replayed: ['Jawaban ini sudah pernah dipakai', 'This answer was already used'],
  badMac: ['Permintaan ini tidak dibuat untuk kunci API ini', 'This request was not issued to this API key'],
  wrongSigner: [
    'Tanda tangan bukan dari alamat pemegang: yang menunjukkan tidak memegang kredensial ini',
    'The signature is not from the holder address: the person presenting does not hold this credential',
  ],
}
const CONFIRMED: [string, string] = [
  'Pemegang dikonfirmasi: yang menunjukkan menguasai alamat pemegang',
  'Holder confirmed: the person presenting controls the holder address',
]

/** One line about a holder check, in `locale` (verify-api, docs). */
export function holderReasonText(c: { confirmed: true } | { confirmed: false; reason: HolderReason }, locale: Locale): string {
  const [id, en] = c.confirmed ? CONFIRMED : REASON[c.reason]
  return locale === 'en' ? en : id
}
