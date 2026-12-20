// Deterministic fixtures shared with Solidity (contracts/test/fixtures/*.json). Each Foundry parity test recomputes
// on-chain what this TypeScript produced (leaf encoding, Merkle proofs, commit-reveal seals, EIP-712 signatures),
// so an encoding change on either side breaks a test. Regenerate with `pnpm fixtures`; test/fixtures.test.ts fails
// if a committed fixture is stale.
import { type Hex, keccak256, parseSignature, sha256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  amountCommitment,
  buildTree,
  canonical,
  contextRecord,
  contextSalt,
  FEE_TYPE,
  type GradeRecord,
  graduationRecord,
  leafHash,
  NIK_ATTRIBUTE,
  NIK_VALIDITY_SEC,
  nikCommitment,
  nimHash,
  proofFor,
  receiptHash,
  sealOf,
} from './index.ts'
import {
  ACKNOWLEDGE_TYPES,
  CONFIRM_REFUND_TYPES,
  didDomain,
  FILE_OBJECTION_TYPES,
  fundDomain,
  OBJECTION_KIND,
  objectionDomain,
  paymentLedgerDomain,
  REVOKE_ATTRIBUTE_TYPES,
  SET_ATTRIBUTE_TYPES,
} from './typed-data.ts'

export const FIXTURE_PROGRAM = 'KSA/S1-INFORMATIKA'
export const FIXTURE_SEMESTER = 20251

const salt = (n: number) => keccak256(toHex(`elise-fixture-salt-${n}`))

/**
 * Eight records: two courses, scores with and without decimals, one graduation (yudisium) record, and the first
 * student's reserved KTM and scholarship records (salted for their context, see contexts.ts).
 */
export const FIXTURE_RECORDS: GradeRecord[] = [
  { nim: '2305110001', salt: salt(1), courseCode: 'IF2201', credits: 3, letterGrade: 'A', score: '88.50', version: 1 },
  { nim: '2305110002', salt: salt(2), courseCode: 'IF2201', credits: 3, letterGrade: 'B+', score: '79.25', version: 1 },
  { nim: '2305110003', salt: salt(3), courseCode: 'IF2201', credits: 3, letterGrade: 'C', score: 61, version: 1 },
  { nim: '2305110001', salt: salt(1), courseCode: 'IF2305', credits: 2, letterGrade: 'A-', score: '84.00', version: 2 },
  { nim: '2305110004', salt: salt(4), courseCode: 'IF2305', credits: 2, letterGrade: 'E', score: '0', version: 1 },
  graduationRecord('2305110001', salt(1), '3.62'),
  contextRecord('2305110001', salt(1), 'card'),
  contextRecord('2305110001', salt(1), 'fund'),
]
/** Index of the first student's scholarship record in FIXTURE_RECORDS (what EducationFund.authorize accepts). */
export const FIXTURE_FUND_LEAF = 7

export function merkleFixture() {
  const programId = keccak256(toHex(FIXTURE_PROGRAM))
  const { tree, root, count } = buildTree(FIXTURE_RECORDS)
  return {
    programId,
    semesterId: FIXTURE_SEMESTER,
    root,
    count,
    leaves: FIXTURE_RECORDS.map(r => {
      const [nimHash, courseCode, credits, letterGrade, scoreX100, version] = canonical(r)
      return {
        nimHash,
        courseCode,
        credits,
        letterGrade,
        scoreX100,
        version,
        leaf: leafHash(canonical(r)),
        proof: proofFor(tree, r, programId, FIXTURE_SEMESTER).proof as Hex[],
      }
    }),
  }
}

const vOf = (sig: Hex) => {
  const p = parseSignature(sig)
  return { v: Number(p.v ?? BigInt(27 + (p.yParity ?? 0))), r: p.r, s: p.s }
}

// ---- EthereumDIDRegistry.setAttributeSigned + revokeAttributeSigned (did.json) ----
// The Foundry test deploys the registry at `registry` on `chainId`, recomputes the NIK commitment from `nik` and
// `salt`, submits the SetAttribute signature (nonce 0), then the RevokeAttribute signature (nonce 1).
export const DID_FIXTURE = {
  registry: '0x00000000000000000000000000000000000d1d00' as Hex,
  chainId: 31337,
  studentKey: keccak256(toHex('elise-fixture-student')),
  nik: '9901010101050001',
  salt: keccak256(toHex('elise-fixture-nik-salt')),
}

export async function didFixture() {
  const student = privateKeyToAccount(DID_FIXTURE.studentKey)
  const domain = didDomain(DID_FIXTURE.chainId, DID_FIXTURE.registry)
  const name = NIK_ATTRIBUTE
  const value = nikCommitment(DID_FIXTURE.nik, DID_FIXTURE.salt)
  const validity = BigInt(NIK_VALIDITY_SEC)
  const signature = await student.signTypedData({
    domain,
    types: SET_ATTRIBUTE_TYPES,
    primaryType: 'SetAttribute',
    message: { identity: student.address, name, value, validity, nonce: 0n },
  })
  const revoke = await student.signTypedData({
    domain,
    types: REVOKE_ATTRIBUTE_TYPES,
    primaryType: 'RevokeAttribute',
    message: { identity: student.address, name, value, nonce: 1n },
  })
  return {
    registry: DID_FIXTURE.registry,
    chainId: DID_FIXTURE.chainId,
    identity: student.address,
    nik: DID_FIXTURE.nik,
    salt: DID_FIXTURE.salt,
    name,
    value,
    validity: Number(validity),
    ...vOf(signature),
    revoke: vOf(revoke),
  }
}

// ---- AcademicAnchor commit-reveal (seal.json) ----
// Seals for the merkle fixture's root, as campus-adapter and pddikti-attester compute them.
export const SEAL_FIXTURE = {
  campus: '0x00000000000000000000000000000000000000ca' as Hex,
  pddikti: '0x00000000000000000000000000000000000000dd' as Hex,
  campusSalt: keccak256(toHex('elise-fixture-campus-salt')),
  pddiktiSalt: keccak256(toHex('elise-fixture-pddikti-salt')),
}

export function sealFixture() {
  const { programId, semesterId, root, count } = merkleFixture()
  const f = SEAL_FIXTURE
  return {
    programId,
    semesterId,
    root,
    count,
    campus: f.campus,
    pddikti: f.pddikti,
    campusSalt: f.campusSalt,
    pddiktiSalt: f.pddiktiSalt,
    campusSeal: sealOf(root, count, f.campusSalt, f.campus, programId, semesterId),
    pddiktiSeal: sealOf(root, count, f.pddiktiSalt, f.pddikti, programId, semesterId),
  }
}

// ---- EducationFund.acknowledge (fund-ack.json) ----
// The student's wallet signs the commitment of the amount actually received.
export const FUND_FIXTURE = {
  fund: '0x00000000000000000000000000000000000f0d00' as Hex,
  chainId: 31337,
  studentKey: keccak256(toHex('elise-fixture-student')),
  fundId: keccak256(toHex('KIP-KULIAH-2025')),
  semesterId: FIXTURE_SEMESTER,
  amountSalt: keccak256(toHex('elise-fixture-amount-salt')),
}

export async function fundAckFixture() {
  const f = FUND_FIXTURE
  const student = privateKeyToAccount(f.studentKey)
  const nimHash = canonical(FIXTURE_RECORDS[FIXTURE_FUND_LEAF]!)[0]
  const receivedHash = amountCommitment(4_800_000n, f.amountSalt)
  const signature = await student.signTypedData({
    domain: fundDomain(f.chainId, f.fund),
    types: ACKNOWLEDGE_TYPES,
    primaryType: 'Acknowledge',
    message: { fundId: f.fundId, semesterId: f.semesterId, nimHash, receivedHash },
  })
  return {
    fund: f.fund,
    chainId: f.chainId,
    student: student.address,
    fundId: f.fundId,
    semesterId: f.semesterId,
    leaf: FIXTURE_FUND_LEAF,
    nimHash,
    amount: 4_800_000,
    amountSalt: f.amountSalt,
    receivedHash,
    ...vOf(signature),
  }
}

// ---- PaymentLedger.confirmRefund (refund.json) ----
// The bank refunds part of a UKT payment; the student's wallet signs the commitment of what arrived.
export const REFUND_FIXTURE = {
  ledger: '0x00000000000000000000000000000000000ed9e0' as Hex,
  chainId: 31337,
  studentKey: keccak256(toHex('elise-fixture-student')),
  paymentRef: keccak256(toHex('elise-fixture-payment-ref')),
  refundReceipt: keccak256(toHex('elise-fixture-refund-receipt')),
  amountSalt: keccak256(toHex('elise-fixture-refund-salt')),
}

export async function refundFixture() {
  const f = REFUND_FIXTURE
  const student = privateKeyToAccount(f.studentKey)
  const programId = keccak256(toHex(FIXTURE_PROGRAM))
  const receipt = receiptHash({
    programId,
    nim: FIXTURE_RECORDS[0]!.nim,
    semester: FIXTURE_SEMESTER,
    payer: 'MAHASISWA',
    feeType: 'UKT',
    amount: 4_800_000,
    paidAt: 1767225600,
    ref: f.paymentRef,
  })
  const receivedHash = amountCommitment(2_400_000n, f.amountSalt)
  const signature = await student.signTypedData({
    domain: paymentLedgerDomain(f.chainId, f.ledger),
    types: CONFIRM_REFUND_TYPES,
    primaryType: 'ConfirmRefund',
    message: { programId, receipt, refundReceipt: f.refundReceipt, receivedHash },
  })
  return {
    ledger: f.ledger,
    chainId: f.chainId,
    student: student.address,
    programId,
    feeType: FEE_TYPE.UKT,
    receipt,
    refundReceipt: f.refundReceipt,
    amount: 2_400_000,
    amountSalt: f.amountSalt,
    receivedHash,
    ...vOf(signature),
  }
}

// ---- ObjectionRegistry.file (objection.json) ----
// The student objects to a grade, citing an evidence file by its SHA-256 (as DocumentRegistry records it).
export const OBJECTION_FIXTURE = {
  registry: '0x00000000000000000000000000000000000ab1e0' as Hex,
  chainId: 31337,
  studentKey: keccak256(toHex('elise-fixture-student')),
}

export async function objectionFixture() {
  const f = OBJECTION_FIXTURE
  const student = privateKeyToAccount(f.studentKey)
  const programId = keccak256(toHex(FIXTURE_PROGRAM))
  // salted for objections only: never the NIM hash of the student's grade leaves
  const subject = nimHash(FIXTURE_RECORDS[0]!.nim, contextSalt(FIXTURE_RECORDS[0]!.salt, 'objection'))
  const evidenceHash = sha256(toHex('elise-fixture-bukti-banding.pdf'))
  const message = {
    student: student.address,
    programId,
    semesterId: FIXTURE_SEMESTER,
    kind: OBJECTION_KIND.GRADE,
    subject,
    evidenceHash,
    nonce: 0n,
  }
  const signature = await student.signTypedData({
    domain: objectionDomain(f.chainId, f.registry),
    types: FILE_OBJECTION_TYPES,
    primaryType: 'FileObjection',
    message,
  })
  return { registry: f.registry, chainId: f.chainId, ...message, nonce: 0, ...vOf(signature) }
}
