// Unlinkability between the places a student shows up on-chain. A student has one login and one wallet, but every
// context (diploma, KTM, scholarships, objections, refunds, DID) uses its own address and its own salted NIM hash, so
// public chain data and what a holder discloses in one context can't be matched to another context.
//
// - Addresses: the browser derives one key per context from the student's wallet (its private key for the demo wallet,
//   or a signature-derived seed for an embedded wallet) with contextPrivateKey. Services never hold these keys; the
//   portal keeps only the addresses, each registered with a signature by its own key.
// - Identifiers: the grade leaves of a semester share one salted NIM hash (it is what a diploma or grade proof
//   discloses). Anything per-student written on-chain in another context uses a salt derived from the semester salt for
//   that context (contextSalt). The card and fund contracts need a Merkle proof that the student is in the agreed
//   report, so the semester report carries one reserved record per student for each of those contexts
//   (contextRecord), salted for it; StudentCardRegistry and EducationFund accept only their own reserved record.
import { concat, encodeAbiParameters, type Hex, keccak256, parseAbiParameters, toHex } from 'viem'
import type { GradeRecord } from './index.ts'

/** Every context with its own address. */
export const WALLET_CONTEXTS = ['diploma', 'card', 'fund', 'objection', 'payment', 'did'] as const
export type WalletContext = (typeof WALLET_CONTEXTS)[number]
export const isWalletContext = (x: unknown): x is WalletContext =>
  typeof x === 'string' && (WALLET_CONTEXTS as readonly string[]).includes(x)

export const CONTEXT_KEY_DOMAIN = 'elise/ctx/v1/'
/** Order of the secp256k1 group. */
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n

/**
 * The private key of one context: keccak256(seed ‖ "elise/ctx/v1/<context>/" ‖ programId) reduced into [1, n-1].
 * `seed` is the wallet's private key (demo wallet) or keccak256 of its signature over contextSeedMessage (embedded
 * wallet). Deterministic, so the same wallet always finds the same addresses again; one-way, so a context address
 * says nothing about the wallet or the other contexts.
 */
export function contextPrivateKey(seed: Hex, context: WalletContext, programId: Hex): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(seed)) throw new Error('seed harus 32 byte')
  if (!/^0x[0-9a-fA-F]{64}$/.test(programId)) throw new Error('programId harus 32 byte')
  const h = BigInt(keccak256(concat([seed, toHex(`${CONTEXT_KEY_DOMAIN}${context}/`), programId])))
  return toHex((h % (N - 1n)) + 1n, { size: 32 })
}

/**
 * Seed of the context keys for a wallet whose key can't be read (an embedded wallet): keccak256 of its EIP-191
 * signature over this text. Wallets sign deterministically (RFC 6979), so the seed is the same on every device.
 */
export const contextSeedMessage = (address: string) =>
  `ELISE: buka alamat terpisah per keperluan untuk dompet ${address}\nTanda tangan ini tidak mengirim dana dan tidak dicatat di chain.`
export const contextSeedOf = (signature: Hex): Hex => keccak256(signature)

const saltParams = parseAbiParameters('string, string, bytes32')
export const CONTEXT_SALT_DOMAIN = 'ELISE/konteks/v1'
/** The salt of one context, derived from the student's semester salt. One-way: it doesn't reveal the semester salt. */
export const contextSalt = (semesterSalt: Hex, context: WalletContext): Hex =>
  keccak256(encodeAbiParameters(saltParams, [CONTEXT_SALT_DOMAIN, context, semesterSalt]))

/** Reserved course codes of the per-context records in a semester report (never valid SIAKAD course codes). */
export const CONTEXT_COURSE = { card: '@KTM', fund: '@DANA' } as const
export type RecordContext = keyof typeof CONTEXT_COURSE
/** Letter of a context record: the student is in the semester's report. */
export const ENROLLED = 'TERDAFTAR'

/** The reserved record of one context: proves "in this agreed report" with a NIM hash salted for that context only. */
export const contextRecord = (nim: string, semesterSalt: Hex, context: RecordContext): GradeRecord => ({
  nim,
  salt: contextSalt(semesterSalt, context),
  courseCode: CONTEXT_COURSE[context],
  credits: 0,
  letterGrade: ENROLLED,
  score: 0,
  version: 1,
})

const RESERVED = new Set<string>(Object.values(CONTEXT_COURSE))
export const isContextRecord = (r: Pick<GradeRecord, 'courseCode'>) => RESERVED.has(r.courseCode.trim().toUpperCase())
export const contextOfRecord = (r: Pick<GradeRecord, 'courseCode'>): RecordContext | null => {
  const code = r.courseCode.trim().toUpperCase()
  return (Object.keys(CONTEXT_COURSE) as RecordContext[]).find(c => CONTEXT_COURSE[c] === code) ?? null
}

/**
 * How many records a report holds for people to read: grades and YUDISIUM decisions, without the reserved per-context
 * records. The on-chain count (`buildTree().count`, sealed and revealed) stays the number of every leaf.
 */
export const reportedRecordCount = (records: readonly Pick<GradeRecord, 'courseCode'>[]) => records.filter(r => !isContextRecord(r)).length
