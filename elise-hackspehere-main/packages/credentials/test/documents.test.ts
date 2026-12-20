import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { type Hex, keccak256, toHex } from 'viem'
import { assessDocument, credentialErrorText, type DocumentRecord, documentKindLabel, sha256Hex } from '../src/index.ts'

const A = keccak256(toHex('KSA/S1-INFORMATIKA'))
const B = keccak256(toHex('KSB/S1-SISTEM-INFORMASI'))
const ZERO = `0x${'0'.repeat(64)}` as Hex
const rec = (programId: Hex, recordedAt: number, revoked = false): DocumentRecord => ({
  programId,
  kind: 2,
  issuer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  recordedAt,
  ref: ZERO,
  revoked,
  reasonHash: revoked ? keccak256(toHex('salah unggah')) : ZERO,
})

test('sha256Hex matches node:crypto, for ArrayBuffer and Uint8Array, and changes with one byte', async () => {
  const bytes = new TextEncoder().encode('SK Yudisium No. 12/2026')
  const expected = `0x${createHash('sha256').update(bytes).digest('hex')}`
  assert.equal(await sha256Hex(bytes), expected)
  assert.equal(await sha256Hex(bytes.buffer.slice(0) as ArrayBuffer), expected)
  const edited = Uint8Array.from(bytes)
  edited[0] = edited[0]! ^ 1
  assert.notEqual(await sha256Hex(edited), expected)
  assert.equal(await sha256Hex(new Uint8Array()), '0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
})

test('kind labels, including an unknown kind', () => {
  assert.equal(documentKindLabel(2), 'SK yudisium')
  assert.equal(documentKindLabel(9), 'Jenis tidak dikenal (9)')
})

test('not found, valid, revoked', () => {
  const none = assessDocument([])
  assert.deepEqual(
    { ...none, trail: undefined },
    {
      outcome: 'notFound',
      records: [],
      active: 0,
      multipleClaims: false,
      provisional: false,
      anchored: null,
      sealed: null,
      trail: undefined,
    },
  )
  const one = assessDocument([rec(A, 100)])
  assert.equal(one.outcome, 'valid')
  assert.equal(one.records[0]!.kindLabel, 'SK yudisium')
  assert.equal(one.multipleClaims, false)
  assert.equal(assessDocument([rec(A, 100, true)]).outcome, 'revoked')
})

test('the same file recorded by two programs is flagged, oldest first; one active record keeps it valid', () => {
  const r = assessDocument([rec(B, 200), rec(A, 100, true)])
  assert.equal(r.multipleClaims, true)
  assert.equal(r.outcome, 'valid')
  assert.equal(r.active, 1)
  assert.deepEqual(
    r.records.map(x => x.programId),
    [A, B],
  )
})

test('kind labels in English', () => {
  assert.equal(documentKindLabel(2, 'en'), 'Graduation decree (SK yudisium)')
  assert.equal(documentKindLabel(9, 'en'), 'Unknown kind (9)')
  assert.equal(assessDocument([rec(A, 100)], 'en').records[0]!.kindLabel, 'Graduation decree (SK yudisium)')
})

test('decoder messages in English', () => {
  assert.equal(credentialErrorText('Versi paket ijazah tidak dikenal: 1', 'en'), 'Unknown diploma link version: 1')
  assert.equal(credentialErrorText('Paket KTM tidak lengkap', 'en'), 'The student card link is incomplete')
  assert.equal(credentialErrorText('Kwitansi tidak lengkap', 'id'), 'Kwitansi tidak lengkap')
  assert.equal(credentialErrorText('something else', 'en'), 'something else')
})

const at = (block: bigint, records: DocumentRecord[]) => ({ state: 'proven' as const, blockNumber: block, records })

test('anchored proof: proven records verify, a later record is provisional, a hidden revocation or record is invalid', () => {
  const live = [rec(A, 100), rec(B, 200)]
  let r = assessDocument(live, 'en', { anchored: at(5n, live) })
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, false)
  assert.equal(r.anchored?.status, 'ok')
  assert.deepEqual(
    r.records.map(x => x.proven),
    [true, true],
  )

  // B recorded after the anchor: still valid on A, which is proven
  r = assessDocument(live, 'en', { anchored: at(5n, [live[0]!]) })
  assert.equal(r.provisional, false)
  assert.deepEqual(
    r.records.map(x => x.proven),
    [true, false],
  )

  // the only record is newer than the anchor: valid, but awaiting the anchor
  r = assessDocument([rec(A, 100)], 'en', { anchored: at(5n, []) })
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, true)
  assert.equal(r.anchored?.status, 'warn')
  assert.match(r.anchored?.detail ?? '', /after the latest anchor/)

  // revoked after the anchor: the live revocation stands
  r = assessDocument([rec(A, 100, true)], 'en', { anchored: at(5n, [rec(A, 100)]) })
  assert.equal(r.outcome, 'revoked')

  // the anchored block shows a revocation the RPC hides, or a record the RPC dropped
  for (const proven of [[rec(A, 100, true)], [rec(A, 100), rec(B, 200)]]) {
    r = assessDocument([rec(A, 100)], 'en', { anchored: at(5n, proven) })
    assert.equal(r.outcome, 'invalid')
    assert.equal(r.anchored?.status, 'fail')
    assert.equal(r.provisional, false)
  }
  // the RPC answers "not found" for a file the anchored block holds
  assert.equal(assessDocument([], 'en', { anchored: at(5n, [rec(A, 100)]) }).outcome, 'invalid')

  // no proof possible: provisional
  r = assessDocument([rec(A, 100)], 'en', { anchored: { state: 'unavailable', reason: 'down' } })
  assert.equal(r.provisional, true)
  assert.equal(r.trail.anchored?.state, 'unavailable')
})
