import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTree, type GradeRecord, proofFor } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import {
  decodeDiplomaPackage,
  decodeGradePackage,
  encodeGradePackage,
  type GradeChainReads,
  type GradePackage,
  gradePackageFromProof,
  verifyGradePackage,
} from '../src/index.ts'

const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
const salt = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const ZERO = `0x${'0'.repeat(64)}` as Hex

const firstReport: GradeRecord[] = [
  { nim: '2305110002', salt: salt(1), courseCode: 'IF2201', credits: 3, letterGrade: 'B+', score: '76.00', version: 1 },
  { nim: '2305110003', salt: salt(2), courseCode: 'IF2201', credits: 3, letterGrade: 'C+', score: '62.00', version: 1 },
]
const revisedReport: GradeRecord[] = [{ ...firstReport[0]!, letterGrade: 'A-', score: '81.00', version: 2 }, firstReport[1]!]

const treeFirst = buildTree(firstReport)
const treeRevised = buildTree(revisedReport)
const pkgFirst = gradePackageFromProof(proofFor(treeFirst.tree, firstReport[0]!, programId, 20251), 'Struktur Data')
const pkgRevised = gradePackageFromProof(proofFor(treeRevised.tree, revisedReport[0]!, programId, 20251))

const reads = (over: Partial<GradeChainReads> = {}): GradeChainReads => ({
  status: 'SELARAS',
  alignedRoot: treeFirst.root,
  issuerRoots: [treeFirst.root],
  authorityRoots: [treeFirst.root],
  contract: true,
  ...over,
})
const statusOf = (r: ReturnType<typeof verifyGradePackage>) => Object.fromEntries(r.checks.map(c => [c.id, c.status]))

test('gradePackageFromProof keeps the record fields of the campus proof response, and the title only when given', () => {
  assert.equal(pkgFirst.t, 'nilai')
  assert.equal(pkgFirst.v, 1)
  assert.equal(pkgFirst.semesterId, 20251)
  assert.deepEqual(
    { ...pkgFirst.record, nimHash: undefined },
    { nimHash: undefined, courseCode: 'IF2201', credits: 3, letterGrade: 'B+', scoreX100: 7600, version: 1 },
  )
  assert.equal(pkgFirst.title, 'Struktur Data')
  assert.equal('title' in pkgRevised, false)
})

test('encode → decode round-trips, from a bare fragment or a full link', () => {
  const enc = encodeGradePackage(pkgFirst)
  assert.match(enc, /^[A-Za-z0-9_-]+$/)
  assert.deepEqual(decodeGradePackage(enc), pkgFirst)
  assert.deepEqual(decodeGradePackage(`https://verifikasi.example/nilai/#${enc}`), pkgFirst)
})

test('decode rejects garbage, other packages, and out-of-range fields', () => {
  assert.throws(() => decodeGradePackage('%%%'), /Bukan bukti nilai ELISE/)
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  assert.throws(() => decodeGradePackage(enc({ v: 2, tokenId: 1 })), /Bukan bukti nilai ELISE/)
  assert.throws(() => decodeGradePackage(enc({ ...pkgFirst, v: 9 })), /Versi bukti nilai tidak dikenal: 9/)
  assert.throws(() => decodeGradePackage(enc({ ...pkgFirst, record: { ...pkgFirst.record, scoreX100: 10001 } })), /tidak lengkap/)
  assert.throws(() => decodeGradePackage(enc({ ...pkgFirst, proof: ['0x12'] })), /tidak lengkap/)
  assert.throws(() => decodeGradePackage(enc({ ...pkgFirst, programId: '0x1234' })), /tidak lengkap/)
  // and a grade package is not mistaken for a diploma
  assert.throws(() => decodeDiplomaPackage(encodeGradePackage(pkgFirst)), /Versi paket ijazah tidak dikenal/)
})

test('valid: the record is in the report both sides agree on now', () => {
  const r = verifyGradePackage(pkgFirst, reads())
  assert.equal(r.outcome, 'valid')
  assert.equal(r.valid, true)
  assert.deepEqual(statusOf(r), { agreed: 'ok', current: 'ok', contract: 'ok', semester: 'ok' })
})

test('valid with a warning while a revision is open (SELISIH, alignedRoot still the last agreed one)', () => {
  const r = verifyGradePackage(pkgFirst, reads({ status: 'SELISIH', issuerRoots: [treeFirst.root, treeRevised.root] }))
  assert.equal(r.outcome, 'valid')
  assert.equal(statusOf(r).semester, 'warn')
})

test('revised: agreed once, but the semester was re-agreed with a different root', () => {
  const r = verifyGradePackage(
    pkgFirst,
    reads({
      alignedRoot: treeRevised.root,
      issuerRoots: [treeFirst.root, treeRevised.root],
      authorityRoots: [treeFirst.root, treeRevised.root],
      contract: false,
    }),
  )
  assert.equal(r.outcome, 'revised')
  assert.equal(r.valid, false)
  assert.deepEqual(statusOf(r), { agreed: 'ok', current: 'fail', contract: 'warn', semester: 'ok' })
  assert.equal(
    verifyGradePackage(
      pkgRevised,
      reads({
        alignedRoot: treeRevised.root,
        issuerRoots: [treeFirst.root, treeRevised.root],
        authorityRoots: [treeFirst.root, treeRevised.root],
      }),
    ).outcome,
    'valid',
  )
})

test('reported only: the campus root PDDikti never agreed to', () => {
  const r = verifyGradePackage(pkgRevised, reads({ status: 'SELISIH', issuerRoots: [treeFirst.root, treeRevised.root], contract: false }))
  assert.equal(r.outcome, 'reported')
  assert.equal(statusOf(r).agreed, 'fail')
})

test('unknown: a changed grade no longer reaches any root; pending semester has no agreed root', () => {
  const forged: GradePackage = { ...pkgFirst, record: { ...pkgFirst.record, letterGrade: 'A', scoreX100: 9500 } }
  const r = verifyGradePackage(forged, reads({ contract: false }))
  assert.equal(r.outcome, 'unknown')
  assert.deepEqual(statusOf(r), { agreed: 'fail', current: 'fail', contract: 'warn', semester: 'ok' })

  const pending = verifyGradePackage(pkgFirst, reads({ status: 'MENUNGGU', alignedRoot: ZERO, authorityRoots: [], contract: false }))
  assert.equal(pending.outcome, 'reported')
  assert.match(pending.checks.find(c => c.id === 'current')!.detail, /Belum ada laporan yang disepakati/)
  assert.equal(statusOf(pending).semester, 'warn')
})

test('a contract that disagrees with the local proof check makes it invalid', () => {
  const r = verifyGradePackage(pkgFirst, reads({ contract: false }))
  assert.equal(r.valid, false)
  assert.equal(statusOf(r).contract, 'fail')
})

test('English check details', () => {
  const ok = verifyGradePackage(pkgFirst, reads(), 'en')
  assert.match(ok.checks.find(c => c.id === 'agreed')!.detail, /^This grade is in the report the campus sent/)
  assert.match(ok.checks.find(c => c.id === 'semester')!.detail, /^This semester report is verified/)
  const pending = verifyGradePackage(pkgFirst, reads({ status: 'MENUNGGU', alignedRoot: ZERO, authorityRoots: [], contract: false }), 'en')
  assert.match(pending.checks.find(c => c.id === 'current')!.detail, /no agreed report for this semester yet/)
})

const proven = (over: Record<string, unknown> = {}) => ({
  state: 'proven' as const,
  blockNumber: 7n,
  status: 'SELARAS' as const,
  alignedRoot: treeFirst.root,
  issuer: [{ root: treeFirst.root }],
  authority: [{ root: treeFirst.root }],
  ...over,
})

test('anchored proof: valid only when the anchored report gives the same answer; contradictions are invalid', () => {
  let r = verifyGradePackage(pkgFirst, reads({ anchored: proven() }), 'en')
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, false)
  assert.equal(statusOf(r).anchored, 'ok')
  assert.deepEqual(r.trail.anchored, { state: 'proven', basis: undefined, blockNumber: 7n })

  // without a proof, or reported after the anchor: valid, but awaiting the anchor
  assert.equal(verifyGradePackage(pkgFirst, reads()).provisional, true)
  r = verifyGradePackage(pkgFirst, reads({ anchored: proven({ alignedRoot: ZERO, issuer: [], authority: [] }) }), 'en')
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, true)
  assert.equal(statusOf(r).anchored, 'warn')

  // the revision is newer than the anchor: the revised grade waits, the old one is revised already
  const revised = reads({
    alignedRoot: treeRevised.root,
    issuerRoots: [treeFirst.root, treeRevised.root],
    authorityRoots: [treeFirst.root, treeRevised.root],
  })
  r = verifyGradePackage(pkgRevised, { ...revised, anchored: proven() })
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, true)
  assert.equal(verifyGradePackage(pkgFirst, { ...revised, contract: false, anchored: proven() }).outcome, 'revised')

  // the RPC rewrote history, or hides an agreed report the anchored block holds
  for (const over of [{ issuer: [{ root: treeRevised.root }] }, { authority: [{ root: treeFirst.root }, { root: treeRevised.root }] }]) {
    r = verifyGradePackage(pkgFirst, reads({ anchored: proven(over) }))
    assert.equal(r.outcome, 'invalid')
    assert.equal(r.valid, false)
    assert.equal(statusOf(r).anchored, 'fail')
  }
  r = verifyGradePackage(pkgFirst, reads({ alignedRoot: ZERO, contract: false, anchored: proven() }))
  assert.equal(r.outcome, 'invalid')
})

test('sealed proof: a report newer than the anchor, proven at a validator-sealed block, adds evidence and stays provisional', () => {
  const seal = { state: 'sealed' as const, signers: [{ address: `0x${'1'.repeat(40)}` as Hex, name: 'Kemdikti' }], total: 1, quorum: 1 }
  const r = verifyGradePackage(
    pkgFirst,
    reads({
      anchored: proven({ alignedRoot: ZERO, issuer: [], authority: [] }),
      sealed: proven({ basis: 'sealed', blockNumber: 9n, seal }),
    }),
    'en',
  )
  assert.equal(r.provisional, true)
  assert.equal(statusOf(r).sealed, 'ok')
  assert.match(
    r.checks.find(c => c.id === 'sealed')!.detail,
    /^Sealed by 1 of 1 consortium validators \(Kemdikti\) at block #9; awaiting the public anchor$/,
  )
  assert.equal(r.trail.sealed?.state === 'proven' && r.trail.sealed.holds, true)
  // proven at the anchor already: no sealed check
  assert.equal(statusOf(verifyGradePackage(pkgFirst, reads({ anchored: proven(), sealed: proven({ seal }) }))).sealed, undefined)
})
