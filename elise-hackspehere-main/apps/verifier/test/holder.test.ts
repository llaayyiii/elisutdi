import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeHolderChallenge, encodeHolderChallenge, encodeHolderResponse, holderTypedData, memoryHolderStore } from '@elise/credentials'
import type { Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { challengeQrText, checkAnswer, issueChallenge } from '../src/lib/holder.ts'
import { howChecked } from '../src/lib/how.ts'

const holder = privateKeyToAccount(generatePrivateKey())
const NOW = 1_790_000_000
const expect = {
  chainId: 31337,
  contract: '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Hex,
  kind: 'diploma' as const,
  credentialId: 1,
  holder: holder.address,
  verifier: 'https://verify.utdi.me',
}
const answerFor = async (ch: ReturnType<typeof issueChallenge>, by = holder) =>
  encodeHolderResponse({ nonce: ch.nonce, signature: await by.signTypedData(holderTypedData(ch)) })

test('a request issued on this page, answered by the holder → confirmed once; a second use → replayed', async () => {
  const store = memoryHolderStore()
  const ch = issueChallenge(store, expect, NOW)
  const answer = await answerFor(ch)
  assert.deepEqual(await checkAnswer(store, `  ${answer}\n`, expect, NOW + 20), { state: 'confirmed' })
  assert.deepEqual(await checkAnswer(store, answer, expect, NOW + 25), { state: 'failed', reason: 'replayed' })
})

test('refused: another key, a request from another page, expired, unreadable', async () => {
  const store = memoryHolderStore()
  const ch = issueChallenge(store, expect, NOW)
  const stranger = privateKeyToAccount(generatePrivateKey())
  assert.deepEqual(await checkAnswer(store, await answerFor(ch, stranger), expect, NOW), { state: 'failed', reason: 'wrongSigner' })
  // a request made in another tab or by another verifier: this page never issued its nonce
  const elsewhere = issueChallenge(memoryHolderStore(), expect, NOW)
  assert.deepEqual(await checkAnswer(store, await answerFor(elsewhere), expect, NOW), { state: 'failed', reason: 'unknownNonce' })
  assert.deepEqual(await checkAnswer(store, await answerFor(ch), expect, ch.expiresAt + 1), { state: 'failed', reason: 'expired' })
  assert.deepEqual(await checkAnswer(store, 'ELISE-HR1.abc', expect, NOW), { state: 'failed', reason: 'unreadable' })
})

test("the request's QR opens the student's page in the portal when the portal is known", () => {
  const ch = issueChallenge(memoryHolderStore(), expect, NOW)
  const code = `ELISE-HC1.${'A'.repeat(10)}`
  assert.equal(challengeQrText(null, 'ijazah', code), code)
  assert.equal(challengeQrText('https://elise.utdi.me', 'ktm', code), `https://elise.utdi.me/mahasiswa/ktm?tantangan=${code}`)
  // the portal reads the code back out of that link
  assert.deepEqual(decodeHolderChallenge(challengeQrText('https://elise.utdi.me', 'ijazah', encodeHolderChallenge(ch))), ch)
})

test('"How this was checked": link only, confirmed, failed with the reason; grade proofs are not tied to a holder', () => {
  const base = { kind: 'ijazah' as const, trail: null, anchored: null, publicName: null }
  const line = (holderState: Parameters<typeof howChecked>[0]['holder']) =>
    howChecked({ ...base, holder: holderState }).find(s => s.key === 'holder')
  assert.deepEqual(line({ state: 'linkOnly' }), { key: 'holder', mark: 'skip', text: 'Holder not confirmed (link only)' })
  assert.deepEqual(line({ state: 'confirmed' }), {
    key: 'holder',
    mark: 'ok',
    text: 'Holder confirmed: the person presenting controls the holder address',
  })
  assert.equal(line({ state: 'failed', reason: 'wrongSigner' })?.mark, 'fail')
  assert.match(line({ state: 'failed', reason: 'expired' })?.text ?? '', /^Holder not confirmed: the request expired/)
  assert.equal(
    howChecked({ ...base }).some(s => s.key === 'holder'),
    false,
  )
  assert.match(
    howChecked({ kind: 'nilai', trail: null, anchored: null, publicName: null, holder: { state: 'notApplicable' } }, 'id').at(-1)?.text ??
      '',
    /^Bukti nilai tidak terikat ke pemegang/,
  )
})
