import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  apiVerifierName,
  checkHolderProof,
  decodeHolderChallenge,
  decodeHolderResponse,
  encodeHolderChallenge,
  encodeHolderResponse,
  HOLDER_CHALLENGE_TTL_SEC,
  HolderCodeError,
  type HolderExpectation,
  HolderReplayGuard,
  holderChallengeBook,
  holderChallengeProblem,
  holderReasonText,
  holderTypedData,
  holderVerifierLabel,
  memoryHolderStore,
  newHolderChallenge,
} from '../src/index.ts'

const holder = privateKeyToAccount(generatePrivateKey())
const stranger = privateKeyToAccount(generatePrivateKey())
const SBT = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Hex
const CARDS = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Hex
const NOW = 1_790_000_000
const ORIGIN = 'https://verify.utdi.me'

const challenge = (over: Partial<Parameters<typeof newHolderChallenge>[0]> = {}) =>
  newHolderChallenge({
    chainId: 31337,
    contract: SBT,
    verifier: ORIGIN,
    kind: 'diploma',
    credentialId: 1,
    holder: holder.address,
    now: NOW,
    ...over,
  })
const expect = (over: Partial<HolderExpectation> = {}): HolderExpectation => ({
  chainId: 31337,
  contract: SBT,
  kind: 'diploma',
  credentialId: 1,
  holder: holder.address,
  verifier: ORIGIN,
  ...over,
})
const sign = (ch: ReturnType<typeof challenge>, by = holder, domain?: { chainId: number; contract: Hex }) =>
  by.signTypedData(holderTypedData(ch, domain))

test('a challenge round-trips through its short code, with and without the API tag', () => {
  const ch = challenge()
  const code = encodeHolderChallenge(ch)
  assert.match(code, /^ELISE-HC1\.[A-Za-z0-9_-]+$/)
  assert.ok(code.length < 200, `${code.length} characters`)
  assert.deepEqual(decodeHolderChallenge(code), ch)
  assert.equal(ch.expiresAt - ch.issuedAt, HOLDER_CHALLENGE_TTL_SEC)
  assert.equal(ch.nonce.length, 34, '128-bit nonce')
  assert.notEqual(challenge().nonce, ch.nonce)

  const tagged = { ...challenge({ verifier: apiVerifierName('HR PT Contoh') }), mac: `0x${'ab'.repeat(16)}` as Hex }
  assert.deepEqual(decodeHolderChallenge(encodeHolderChallenge(tagged)), tagged)
  // pasted with line breaks, or inside the portal link a QR carries
  assert.deepEqual(decodeHolderChallenge(`  ${code.slice(0, 40)}\n${code.slice(40)} `), ch)
  assert.deepEqual(decodeHolderChallenge(`https://elise.utdi.me/mahasiswa/ijazah?tantangan=${code}`), ch)
})

test('damaged or foreign codes are refused', () => {
  const code = encodeHolderChallenge(challenge())
  assert.throws(() => decodeHolderChallenge('hello'), HolderCodeError)
  assert.throws(() => decodeHolderChallenge(code.slice(0, 60)), HolderCodeError)
  assert.throws(() => decodeHolderResponse(code), HolderCodeError)
  assert.throws(() => challenge({ verifier: 'x'.repeat(200) }), HolderCodeError)
  assert.throws(() => challenge({ ttl: 3600 }), HolderCodeError)
})

test('the holder signs with the context key → confirmed; the response code carries nonce and signature', async () => {
  const ch = challenge()
  const signature = await sign(ch)
  const response = encodeHolderResponse({ nonce: ch.nonce, signature })
  assert.match(response, /^ELISE-HR1\./)
  assert.deepEqual(decodeHolderResponse(response), { nonce: ch.nonce, signature })
  const r = await checkHolderProof({ challenge: ch, signature, expect: expect(), now: NOW + 30 })
  assert.deepEqual(r, { confirmed: true, signer: holder.address })
  assert.equal(holderReasonText({ confirmed: true }, 'en'), 'Holder confirmed: the person presenting controls the holder address')
})

test('another key → wrongSigner; expired → expired; tampered challenge → wrongSigner', async () => {
  const ch = challenge()
  const other = await checkHolderProof({ challenge: ch, signature: await sign(ch, stranger), expect: expect(), now: NOW })
  assert.equal(other.confirmed, false)
  assert.equal(!other.confirmed && other.reason, 'wrongSigner')
  assert.equal(!other.confirmed && other.signer, stranger.address)

  const signature = await sign(ch)
  const late = await checkHolderProof({ challenge: ch, signature, expect: expect(), now: ch.expiresAt + 1 })
  assert.deepEqual(late, { confirmed: false, reason: 'expired' })
  const early = await checkHolderProof({ challenge: ch, signature, expect: expect(), now: NOW - 3600 })
  assert.deepEqual(early, { confirmed: false, reason: 'notYetValid' })
  // the same signature over a later expiry (a stretched challenge) does not recover the holder
  const stretched = await checkHolderProof({ challenge: { ...ch, expiresAt: ch.expiresAt + 200 }, signature, expect: expect(), now: NOW })
  assert.equal(!stretched.confirmed && stretched.reason, 'wrongSigner')
  assert.deepEqual(await checkHolderProof({ challenge: ch, signature: '0x1234', expect: expect(), now: NOW }), {
    confirmed: false,
    reason: 'malformed',
  })
})

test('wrong chain id or domain: a challenge for another network, or a signature over another domain', async () => {
  const ch = challenge()
  const signature = await sign(ch)
  assert.deepEqual(await checkHolderProof({ challenge: ch, signature, expect: expect({ chainId: 1 }), now: NOW }), {
    confirmed: false,
    reason: 'wrongChain',
  })
  assert.deepEqual(await checkHolderProof({ challenge: ch, signature, expect: expect({ contract: CARDS }), now: NOW }), {
    confirmed: false,
    reason: 'wrongContract',
  })
  // the holder was tricked into signing for chain 1 / another contract: never recovers the holder here
  for (const domain of [
    { chainId: 1, contract: SBT },
    { chainId: 31337, contract: CARDS },
  ]) {
    const r = await checkHolderProof({ challenge: ch, signature: await sign(ch, holder, domain), expect: expect(), now: NOW })
    assert.equal(!r.confirmed && r.reason, 'wrongSigner', JSON.stringify(domain))
  }
  assert.equal(holderChallengeProblem(ch, expect({ verifier: 'https://evil.example' }), NOW), 'wrongVerifier')
  assert.equal(holderChallengeProblem(ch, expect({ credentialId: 2 }), NOW), 'wrongCredential')
  assert.equal(holderChallengeProblem(ch, expect({ kind: 'card', contract: SBT }), NOW), 'wrongCredential')
  assert.equal(holderChallengeProblem(ch, expect({ holder: stranger.address }), NOW), 'holderChanged')
  assert.equal(holderChallengeProblem(ch, expect({ holder: null }), NOW), 'notHeld')
})

test('the verifier page accepts an answer only for a nonce it issued, once', () => {
  const book = holderChallengeBook(memoryHolderStore())
  const ch = challenge()
  book.issue(ch, NOW)
  const found = book.find(ch.nonce, NOW + 10)
  assert.ok('challenge' in found)
  assert.deepEqual(found.challenge, ch)
  assert.deepEqual(book.find(challenge().nonce, NOW), { reason: 'unknownNonce' })
  book.use(ch, NOW + 20)
  assert.deepEqual(book.find(ch.nonce, NOW + 30), { reason: 'replayed' })
  // long expired entries are dropped
  const old = challenge({ now: NOW - 10_000 })
  book.issue(old, NOW - 10_000)
  assert.deepEqual(book.find(old.nonce, NOW), { reason: 'unknownNonce' })
  // a broken store reads as empty
  const broken = holderChallengeBook({ read: () => '{not json', write: () => {} })
  assert.deepEqual(broken.find(ch.nonce, NOW), { reason: 'unknownNonce' })
})

test('verify-api replay guard: a nonce once, forgotten after it expires', () => {
  const g = new HolderReplayGuard()
  const ch = challenge()
  assert.equal(g.use(ch.nonce, ch.expiresAt, NOW), true)
  assert.equal(g.use(ch.nonce.toUpperCase().replace('0X', '0x') as Hex, ch.expiresAt, NOW + 5), false)
  assert.equal(g.use(ch.nonce, ch.expiresAt, ch.expiresAt + 3600), true)
})

test('who is asking, in plain words', () => {
  assert.deepEqual(holderVerifierLabel(ORIGIN), { kind: 'site', name: 'verify.utdi.me' })
  assert.deepEqual(holderVerifierLabel(apiVerifierName('HR PT Contoh')), { kind: 'api', name: 'HR PT Contoh' })
  assert.equal(holderReasonText({ confirmed: false, reason: 'notApplicable' }, 'en'), "Grade proofs aren't tied to a holder")
  assert.match(holderReasonText({ confirmed: false, reason: 'expired' }, 'id'), /kedaluwarsa/)
})
