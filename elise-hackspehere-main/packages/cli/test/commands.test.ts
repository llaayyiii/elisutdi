import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildTree, canonical, type GradeRecord, leafHash, proofFor } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { didCreateCommand, didInspectCommand } from '../src/commands/did.ts'
import { hashCommand } from '../src/commands/hash.ts'
import { proofCommand } from '../src/commands/proof.ts'
import { verifyCommand } from '../src/commands/verify.ts'

const testRecord: GradeRecord = {
  nim: '2305110001',
  salt: '0x0000000000000000000000000000000000000000000000000000000000000001' as Hex,
  courseCode: 'IF2201',
  credits: 3,
  letterGrade: 'A',
  score: '88.50',
  version: 1,
}

test('hashCommand computes sha256, keccak256, and canonical leaf for GradeRecord', () => {
  const testDir = join(tmpdir(), `elise-hash-test-${Date.now()}`)
  mkdirSync(testDir, { recursive: true })

  const gradeFile = join(testDir, 'grade.json')
  writeFileSync(gradeFile, JSON.stringify(testRecord, null, 2))

  const result = hashCommand(gradeFile)
  assert.equal(result.filePath, gradeFile)
  assert.ok(result.sha256.startsWith('0x'))
  assert.ok(result.keccak256.startsWith('0x'))
  assert.ok(result.merkleLeaf)
  assert.equal(result.merkleLeaf.courseCode, testRecord.courseCode)
  assert.equal(result.merkleLeaf.credits, testRecord.credits)
  assert.equal(result.merkleLeaf.letterGrade, testRecord.letterGrade)

  rmSync(testDir, { recursive: true, force: true })
})

test('didCreateCommand and didInspectCommand handle W3C did:ethr accurately', () => {
  const addr = '0x14dc79964da2c08b23698b3d3cc7ca32193d9955'
  const did = didCreateCommand(addr)
  assert.equal(did, 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955')

  const inspected = didInspectCommand(did)
  assert.equal(inspected.valid, true)
  assert.equal(inspected.address, '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955')

  const invalid = didInspectCommand('did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK')
  assert.equal(invalid.valid, false)
  assert.equal(invalid.address, null)
})

test('proofCommand verifies cryptographic Merkle proofs', () => {
  const testDir = join(tmpdir(), `elise-proof-test-${Date.now()}`)
  mkdirSync(testDir, { recursive: true })

  const { tree, root } = buildTree([testRecord])
  const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
  const proofResult = proofFor(tree, testRecord, programId, 20251)
  const computedLeaf = leafHash(canonical(testRecord))

  const proofFile = join(testDir, 'valid-proof.json')
  writeFileSync(
    proofFile,
    JSON.stringify(
      {
        root,
        leaf: computedLeaf,
        proof: proofResult.proof,
      },
      null,
      2,
    ),
  )

  const isValid = proofCommand(proofFile)
  assert.equal(isValid, true)

  const invalidProofFile = join(testDir, 'invalid-proof.json')
  writeFileSync(
    invalidProofFile,
    JSON.stringify(
      {
        root,
        leaf: '0x0000000000000000000000000000000000000000000000000000000000000000',
        proof: proofResult.proof,
      },
      null,
      2,
    ),
  )

  const isInvalid = proofCommand(invalidProofFile)
  assert.equal(isInvalid, false)

  rmSync(testDir, { recursive: true, force: true })
})

test('verifyCommand verifies standalone Merkle proof and W3C VC JSON', async () => {
  const testDir = join(tmpdir(), `elise-verify-test-${Date.now()}`)
  mkdirSync(testDir, { recursive: true })

  const { tree, root } = buildTree([testRecord])
  const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
  const proofResult = proofFor(tree, testRecord, programId, 20251)
  const computedLeaf = leafHash(canonical(testRecord))

  const proofFile = join(testDir, 'proof.json')
  writeFileSync(
    proofFile,
    JSON.stringify({
      root,
      leaf: computedLeaf,
      proof: proofResult.proof,
    }),
  )

  const proofRes = await verifyCommand(proofFile)
  assert.equal(proofRes.format, 'merkle-proof')
  assert.equal(proofRes.valid, true)

  const vcFile = join(testDir, 'sample-vc.json')
  writeFileSync(
    vcFile,
    JSON.stringify({
      '@context': ['https://www.w3.org/ns/credentials/v2'],
      type: ['VerifiableCredential', 'StudentCard'],
      issuer: 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
      credentialSubject: {
        id: 'did:ethr:0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        nim: '2305110001',
      },
    }),
  )

  const vcRes = await verifyCommand(vcFile)
  assert.equal(vcRes.format, 'w3c-vc')
  assert.equal(vcRes.valid, true)

  rmSync(testDir, { recursive: true, force: true })
})
