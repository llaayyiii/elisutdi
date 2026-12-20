import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeAbiParameters, keccak256, parseAbiParameters } from 'viem'
import {
  buildTree,
  canonical,
  FEE_TYPE,
  type FeeType,
  feeTypeCode,
  type GradeRecord,
  leafHash,
  objectionStatementHash,
  type PaymentRecord,
  proofFor,
  RECEIPT_DOMAIN,
  receiptHash,
} from '../src/index.ts'

const salt = `0x${'11'.repeat(32)}` as const
const records: GradeRecord[] = [
  { nim: '2103110045', salt, courseCode: 'IF2201', credits: 3, letterGrade: 'A', score: '88.50', version: 1 },
  { nim: '2103110046', salt, courseCode: 'IF2201', credits: 3, letterGrade: 'B', score: 74.1, version: 1 },
  { nim: '2103110047', salt, courseCode: 'IF2202', credits: 2, letterGrade: 'A-', score: 85, version: 1 },
]

test('campus and attester get the same root regardless of input order and formatting', () => {
  const campus = buildTree(records)
  const fromFeeder = buildTree(
    JSON.parse(JSON.stringify([...records].reverse())).map((r: GradeRecord) => ({
      ...r,
      nim: ` ${r.nim} `,
      courseCode: r.courseCode.toLowerCase(),
    })),
  )
  assert.equal(campus.root, fromFeeder.root)
})

test('any field change changes the root', () => {
  const base = buildTree(records).root
  const changed = buildTree([{ ...records[0]!, letterGrade: 'A-' }, ...records.slice(1)]).root
  assert.notEqual(base, changed)
})

test('own leafHash matches the library (what the verifier recomputes)', () => {
  const { tree } = buildTree(records)
  const leaf = canonical(records[1]!)
  assert.equal(leafHash(leaf), tree.leafHash(leaf))
  const pkg = proofFor(tree, records[1]!, '0x00', 20251)
  assert.ok(pkg.proof.length > 0)
})

test('score is integer x100 and rejects nonsense', () => {
  assert.equal(canonical(records[0]!)[4], 8850)
  assert.throws(() => canonical({ ...records[0]!, score: '101' }))
})

test('payment receipt: bank and campus agree, any field change breaks it', () => {
  const p = {
    programId: `0x${'aa'.repeat(32)}`,
    nim: '2305110001',
    semester: 20251,
    payer: 'MAHASISWA',
    feeType: 'UKT',
    amount: 4800000,
    paidAt: 1767225600,
    ref: salt,
  } as const
  assert.equal(receiptHash(p), receiptHash({ ...p, nim: ' 2305110001 ' }))
  assert.notEqual(receiptHash(p), receiptHash({ ...p, amount: 4800001 }))
  assert.notEqual(receiptHash(p), receiptHash({ ...p, ref: `0x${'22'.repeat(32)}` }))
  assert.notEqual(receiptHash(p), receiptHash({ ...p, feeType: 'SPI_IPI' }))
})

test('payment receipt hashes the fee type code under the v2 domain', () => {
  const p = {
    programId: `0x${'aa'.repeat(32)}`,
    nim: '2305110001',
    semester: 20251,
    payer: 'KIP',
    feeType: 'WISUDA',
    amount: 750000,
    paidAt: 1767225600,
    ref: salt,
  } as const
  const expected = keccak256(
    encodeAbiParameters(parseAbiParameters('string, bytes32, string, uint32, string, uint8, uint256, uint64, bytes32'), [
      'ELISE/payment/v2',
      p.programId,
      '2305110001',
      20251,
      'KIP',
      3,
      750000n,
      1767225600n,
      salt,
    ]),
  )
  assert.equal(RECEIPT_DOMAIN, 'ELISE/payment/v2')
  assert.equal(receiptHash(p), expected)
})

test('fee type codes match FeeTypes.sol and unknown types are rejected', () => {
  assert.deepEqual(FEE_TYPE, { UKT: 1, SPI_IPI: 2, WISUDA: 3, KKN: 4, DENDA: 5, LAINNYA: 6 })
  assert.equal(feeTypeCode('DENDA'), 5)
  assert.throws(() => feeTypeCode('PARKIR' as FeeType), /unknown fee type/)
  const p = {
    programId: `0x${'aa'.repeat(32)}`,
    nim: '1',
    semester: 20251,
    payer: 'MAHASISWA',
    feeType: 'BOGUS',
    amount: 1,
    paidAt: 1,
    ref: salt,
  }
  assert.throws(() => receiptHash(p as unknown as PaymentRecord))
})

test('seal binds root, count, salt, sealer, program and semester', async () => {
  const { sealOf } = await import('../src/index.ts')
  const root = `0x${'ab'.repeat(32)}` as const
  const salt = `0x${'01'.repeat(32)}` as const
  const prog = `0x${'02'.repeat(32)}` as const
  const a = '0x00000000000000000000000000000000000000ca' as const
  const base = sealOf(root, 10, salt, a, prog, 20251)
  assert.notEqual(base, sealOf(root, 11, salt, a, prog, 20251))
  assert.notEqual(base, sealOf(root, 10, `0x${'03'.repeat(32)}`, a, prog, 20251))
  assert.notEqual(base, sealOf(root, 10, salt, '0x00000000000000000000000000000000000000dd', prog, 20251))
  assert.notEqual(base, sealOf(root, 10, salt, a, prog, 20252))
})

test('amount commitment hides the amount but binds it', async () => {
  const { amountCommitment } = await import('../src/index.ts')
  const salt = `0x${'09'.repeat(32)}` as const
  assert.equal(amountCommitment(4_800_000, salt), amountCommitment(4_800_000n, salt))
  assert.notEqual(amountCommitment(4_800_000, salt), amountCommitment(3_300_000, salt))
})

test('objection statement: formatting of course and text does not matter; course, text, document and salt do', () => {
  const zero = `0x${'00'.repeat(32)}` as const
  const base = { courseCode: 'IF2203', text: 'Nilai UAS saya belum dimasukkan.', document: zero, salt }
  const h = objectionStatementHash(base)
  assert.equal(objectionStatementHash({ ...base, courseCode: ' if2203 ', text: '  Nilai UAS saya belum dimasukkan.\n' }), h)
  for (const changed of [
    { ...base, courseCode: 'IF2202' },
    { ...base, text: 'Nilai UAS saya belum dimasukkan!' },
    { ...base, document: `0x${'22'.repeat(32)}` as const },
    { ...base, salt: `0x${'12'.repeat(32)}` as const },
  ])
    assert.notEqual(objectionStatementHash(changed), h)
})

test('NIK commitment: salted, normalized, and the attribute name is "elise/nikHash"', async () => {
  const { NIK_ATTRIBUTE, isNik, nikCommitment, normalizeNik } = await import('../src/index.ts')
  const { toHex } = await import('viem')
  assert.equal(NIK_ATTRIBUTE, toHex('elise/nikHash', { size: 32 }))
  const salt = `0x${'0a'.repeat(32)}` as const
  assert.equal(nikCommitment('9901 0101 0105 0001', salt), nikCommitment('9901010101050001', salt))
  assert.notEqual(nikCommitment('9901010101050001', salt), nikCommitment('9901010101050001', `0x${'0b'.repeat(32)}`))
  assert.notEqual(nikCommitment('9901010101050001', salt), nikCommitment('9901010101050002', salt))
  assert.equal(normalizeNik('9901.0101.0105.0001'), '9901010101050001')
  for (const bad of ['', '123', '99010101010500011', '990101010105000x']) {
    assert.equal(isNik(bad), false, bad)
    assert.throws(() => nikCommitment(bad, salt), /16 digit/)
  }
})
