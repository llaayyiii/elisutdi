import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type AccessEntry, ownCredentials, recentChecks } from '../lib/access-log.ts'

test('own credentials: only the session NIM, diplomas and KTMs, no duplicates; no NIM → nothing', () => {
  const diplomas = [
    { tokenId: 1, nim: '2305110002' },
    { tokenId: 2, nim: '2305110003' },
    { tokenId: 1, nim: '2305110002' },
  ]
  const cards = [
    { cardId: 4, nim: '2305110002' },
    { cardId: 5, nim: '2305110003' },
  ]
  assert.deepEqual(ownCredentials('2305110002', diplomas, cards), [
    { kind: 'ijazah', id: 1 },
    { kind: 'ktm', id: 4 },
  ])
  assert.deepEqual(ownCredentials('2305110003', diplomas, cards), [
    { kind: 'ijazah', id: 2 },
    { kind: 'ktm', id: 5 },
  ])
  assert.deepEqual(ownCredentials('2399999999', diplomas, cards), [])
  assert.deepEqual(ownCredentials(null, diplomas, cards), [])
})

test('recent checks: the last 7 days only', () => {
  const now = Date.parse('2026-11-22T10:00:00Z')
  const entry = (at: string, id: number): AccessEntry => ({
    id,
    credential: { kind: 'ijazah', id: 1 },
    at,
    endpoint: 'verify',
    organisation: 'PT Data Nusantara',
    purpose: null,
    disclosed: ['name'],
    result: { valid: true, outcome: 'valid', status: { code: 'BERLAKU', label: 'Asli dan berlaku', en: 'Valid' } },
    flag: null,
  })
  const got = recentChecks([entry('2026-11-21T10:00:00Z', 1), entry('2026-11-10T10:00:00Z', 2), entry('bukan tanggal', 3)], now)
  assert.deepEqual(
    got.map(e => e.id),
    [1],
  )
})
