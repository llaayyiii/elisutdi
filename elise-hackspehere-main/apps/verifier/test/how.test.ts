import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ProofTrail } from '@elise/credentials'
import { howChecked, provisionalSubtitle } from '../src/lib/how.ts'

const seal = {
  state: 'sealed' as const,
  signers: ['Kemdikti', 'LLDIKTI', 'PTS'].map((name, i) => ({ address: `0x${String(i + 1).repeat(40)}` as `0x${string}`, name })),
  total: 4,
  quorum: 3,
}
const steps = (trail: ProofTrail | null, anchored: 'ok' | 'warn' | 'fail' | null, locale: 'en' | 'id' = 'en') =>
  howChecked({ kind: 'nilai', trail, anchored, merkle: 'ok', publicName: 'Base Sepolia' }, locale)
const view = (s: ReturnType<typeof steps>) => s.map(x => `${x.key}:${x.mark}:${x.text}`)

test('proven at the anchored block of a QBFT consortium: Merkle, state proof at N, anchor, seals', () => {
  const s = steps({ anchored: { state: 'proven', basis: 'anchored', blockNumber: 120n, seal }, sealed: null }, 'ok')
  assert.deepEqual(view(s), [
    'merkle:ok:Merkle proof: this grade against the fingerprint of the semester report',
    "state:ok:State proof (eth_getProof) at consortium block #120, checked against that block's state root",
    'anchor:ok:Block #120 is anchored on Base Sepolia',
    'seal:ok:Sealed by 3 of 4 consortium validators (Kemdikti, LLDIKTI and PTS)',
  ])
  assert.equal(
    steps({ anchored: { state: 'proven', blockNumber: 120n, seal }, sealed: null }, 'ok', 'id').at(-1)?.text,
    'Ditandatangani 3 dari 4 validator konsorsium (Kemdikti, LLDIKTI dan PTS)',
  )
})

test('written after the last anchor, proven at a validator-signed block: evidence, still awaiting the anchor', () => {
  const trail: ProofTrail = {
    anchored: { state: 'proven', blockNumber: 120n, seal },
    sealed: { state: 'proven', basis: 'sealed', blockNumber: 131n, seal, holds: true },
  }
  const s = steps(trail, 'warn')
  assert.deepEqual(
    s.map(x => [x.key, x.mark]),
    [
      ['merkle', 'ok'],
      ['state', 'ok'],
      ['anchor', 'warn'],
      ['seal', 'ok'],
    ],
  )
  assert.match(s[1]!.text, /block #131, a block signed by the validators but not yet anchored/)
  assert.equal(s[3]!.text, 'Sealed by 3 of 4 consortium validators (Kemdikti, LLDIKTI and PTS), awaiting public anchor')
  assert.equal(provisionalSubtitle(trail, 'fallback'), 'Sealed by 3 of 4 consortium validators, awaiting public anchor.')
  assert.equal(provisionalSubtitle({ ...trail, sealed: { ...trail.sealed!, holds: false } } as ProofTrail, 'fallback'), 'fallback')
})

test('anvil (no QBFT seals) and a missing anchor: plain words, never a failure', () => {
  const na = { state: 'notApplicable' as const, reason: 'dev' }
  let s = steps({ anchored: { state: 'proven', blockNumber: 7n, seal: na }, sealed: null }, 'warn')
  assert.deepEqual(view(s).slice(1), [
    'state:warn:Not yet in consortium block #7, the latest one anchored: written after it',
    'anchor:warn:Not anchored on Base Sepolia yet; check again after the next anchor',
    'seal:skip:Seal check not applicable (development chain)',
  ])
  s = steps({ anchored: { state: 'unavailable', reason: 'public chain down' }, sealed: null }, 'warn')
  assert.equal(s[1]!.text, 'No state proof yet: public chain down')
  assert.equal(s[3]!.text, 'Validator seals not checked: this network has no pinned validator set')
  // a contradiction at the anchored block
  s = steps({ anchored: { state: 'proven', blockNumber: 7n, seal: na }, sealed: null }, 'fail')
  assert.deepEqual(
    s.map(x => x.mark),
    ['ok', 'fail', 'fail', 'skip'],
  )
  // still proving
  assert.deepEqual(
    steps(null, null).map(x => [x.key, x.mark]),
    [
      ['merkle', 'ok'],
      ['state', 'pending'],
    ],
  )
})
