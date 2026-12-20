import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiVerifierName, encodeHolderChallenge, newHolderChallenge } from '@elise/credentials'
import type { Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { holderMark } from '../lib/access-log.ts'
import { type HeldCredential, readHolderRequest, requestFromSearch } from '../lib/holder-proof.ts'

const NOW = 1_790_000_000
const diplomaKey = privateKeyToAccount(generatePrivateKey())
const SBT = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Hex
const CARDS = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Hex
const mine: HeldCredential = { kind: 'diploma', id: 1, holder: diplomaKey.address, chainId: 31337, contract: SBT }

const request = (over: Partial<Parameters<typeof newHolderChallenge>[0]> = {}) =>
  encodeHolderChallenge(
    newHolderChallenge({
      chainId: 31337,
      contract: SBT,
      verifier: 'https://verify.utdi.me',
      kind: 'diploma',
      credentialId: 1,
      holder: diplomaKey.address,
      now: NOW,
      ...over,
    }),
  )

test('a request for the diploma this student holds: who asks, in plain words', () => {
  const r = readHolderRequest(request(), [mine], NOW + 10)
  assert.equal(r.ok, true)
  assert.ok(r.ok)
  assert.deepEqual(r.who, { kind: 'site', name: 'verify.utdi.me' })
  assert.equal(r.credential, mine)
  const api = readHolderRequest(request({ verifier: apiVerifierName('HR PT Contoh') }), [mine], NOW)
  assert.ok(api.ok)
  assert.deepEqual(api.who, { kind: 'api', name: 'HR PT Contoh' })
  // the portal link the checker's QR carries
  assert.equal(readHolderRequest(`https://elise.utdi.me/mahasiswa/ijazah?tantangan=${request()}`, [mine], NOW).ok, true)
})

test('refused before signing: expired, another credential, another holder address, unreadable', () => {
  const reason = (input: string, now = NOW) => {
    const r = readHolderRequest(input, [mine], now)
    return r.ok ? 'ok' : r.reason
  }
  assert.equal(reason(request(), NOW + 301), 'expired')
  assert.equal(reason(request({ now: NOW + 3600 })), 'notYetValid')
  assert.equal(reason(request({ credentialId: 2 })), 'notHeld', 'someone else’s diploma')
  assert.equal(reason(request({ kind: 'card', contract: CARDS })), 'notHeld', 'a KTM, on the diploma page')
  assert.equal(reason(request({ chainId: 1 })), 'notHeld', 'another network')
  assert.equal(reason(request({ contract: CARDS })), 'notHeld', 'another contract')
  assert.equal(reason(request({ holder: privateKeyToAccount(generatePrivateKey()).address })), 'holderChanged')
  assert.equal(reason('ELISE-HC1.rusak'), 'unreadable')
  assert.equal(reason('hello'), 'unreadable')
  assert.equal(readHolderRequest(request(), [], NOW).ok, false, 'no credential held')
})

test('the request a QR brought, and how an access entry reads its holder proof', () => {
  assert.equal(requestFromSearch('?tantangan=ELISE-HC1.abc'), 'ELISE-HC1.abc')
  assert.equal(requestFromSearch('?x=1'), null)
  assert.equal(holderMark({ holderConfirmed: true }), 'confirmed')
  assert.equal(holderMark({ holderConfirmed: false }), 'notConfirmed')
  assert.equal(holderMark({ holderConfirmed: null }), 'linkOnly')
  assert.equal(holderMark({}), 'linkOnly')
})
