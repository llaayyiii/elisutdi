import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  CONTEXT_COURSE,
  canonical,
  contextOfRecord,
  contextPrivateKey,
  contextRecord,
  contextSalt,
  contextSeedOf,
  graduationRecord,
  isContextRecord,
  isCourseRecord,
  isWalletContext,
  nimHash,
  reportedRecordCount,
  WALLET_CONTEXTS,
} from '../src/index.ts'

const seed = `0x${'ab'.repeat(32)}` as const
const programA = keccak256(toHex('KSA/S1-INFORMATIKA'))
const programB = keccak256(toHex('KSB/S1-SISTEM-INFORMASI'))
const salt = `0x${'11'.repeat(32)}` as const

test('one key per context: deterministic, pairwise distinct, distinct per program and per seed', () => {
  const keys = WALLET_CONTEXTS.map(c => contextPrivateKey(seed, c, programA))
  assert.equal(new Set(keys).size, WALLET_CONTEXTS.length)
  assert.deepEqual(
    WALLET_CONTEXTS.map(c => contextPrivateKey(seed, c, programA)),
    keys,
  )
  const addresses = keys.map(k => privateKeyToAccount(k).address)
  assert.equal(new Set(addresses).size, WALLET_CONTEXTS.length)
  assert.notEqual(contextPrivateKey(seed, 'fund', programB), contextPrivateKey(seed, 'fund', programA))
  assert.notEqual(contextPrivateKey(`0x${'ac'.repeat(32)}`, 'fund', programA), contextPrivateKey(seed, 'fund', programA))
  // never the seed itself, and always a valid secp256k1 key
  for (const k of keys) assert.notEqual(k.toLowerCase(), seed)
  assert.throws(() => contextPrivateKey('0x12', 'fund', programA))
})

test('a signature-derived seed is keccak256 of the signature', () => {
  const sig = `0x${'cd'.repeat(65)}` as const
  assert.equal(contextSeedOf(sig), keccak256(sig))
  assert.ok(isWalletContext('diploma') && !isWalletContext('wallet'))
})

test('context salts and records never share the NIM hash of the grade leaves', () => {
  const grade = nimHash('2305110002', salt)
  const hashes = WALLET_CONTEXTS.map(c => nimHash('2305110002', contextSalt(salt, c)))
  assert.equal(new Set([grade, ...hashes]).size, WALLET_CONTEXTS.length + 1)
  const card = contextRecord('2305110002', salt, 'card')
  const fund = contextRecord('2305110002', salt, 'fund')
  assert.equal(canonical(card)[0], nimHash('2305110002', contextSalt(salt, 'card')))
  assert.notEqual(canonical(card)[0], canonical(fund)[0])
  assert.equal(card.courseCode, CONTEXT_COURSE.card)
  assert.equal(contextOfRecord(fund), 'fund')
  assert.ok(isContextRecord(card) && isContextRecord({ courseCode: ' @dana ' }))
  assert.ok(!isCourseRecord(card) && !isCourseRecord(graduationRecord('1', salt, '3.5')))
  assert.ok(isCourseRecord({ courseCode: 'IF2201' }) && !isContextRecord({ courseCode: 'IF2201' }))
  assert.equal(reportedRecordCount([card, fund, { courseCode: 'IF2201' }, graduationRecord('1', salt, '3.5')]), 2)
})
