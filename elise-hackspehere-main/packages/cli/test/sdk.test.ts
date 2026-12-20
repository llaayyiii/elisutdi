import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTree, canonical, type GradeRecord as HashGradeRecord, leafHash, proofFor } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import {
  canonicalLeaf,
  createDid,
  DEFAULT_CONFIG,
  type GradeRecord,
  hashDocument,
  inspectDid,
  keccak256Hex,
  loadCliConfig,
  type MerkleProofInput,
  sha256Hex,
  verifyCredential,
  verifyProof,
} from '../src/index.ts'

const record: GradeRecord = {
  nim: '2305110001',
  salt: '0x0000000000000000000000000000000000000000000000000000000000000001' as Hex,
  courseCode: 'IF2201',
  credits: 3,
  letterGrade: 'A',
  score: '88.50',
  version: 1,
}

function sampleProof(): MerkleProofInput {
  const { tree, root } = buildTree([record as HashGradeRecord])
  const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
  const { proof } = proofFor(tree, record as HashGradeRecord, programId, 20251)
  return { root, leaf: leafHash(canonical(record as HashGradeRecord)), proof }
}

test('sha256Hex and keccak256Hex hash raw bytes', () => {
  const bytes = new TextEncoder().encode('hello')
  assert.equal(sha256Hex(bytes), '0x2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
  assert.ok(keccak256Hex(bytes).startsWith('0x'))
})

test('canonicalLeaf builds the canonical dual-attestation leaf', () => {
  const leaf = canonicalLeaf(record)
  assert.equal(leaf.courseCode, 'IF2201')
  assert.equal(leaf.credits, 3)
  assert.equal(leaf.letterGrade, 'A')
  assert.equal(leaf.scoreX100, 8850)
  assert.equal(leaf.graduation, false)
  assert.ok(leaf.leaf.startsWith('0x'))
  assert.ok(leaf.nimHash.startsWith('0x'))
})

test('hashDocument computes document hashes and a Merkle leaf for a grade record', () => {
  const bytes = new TextEncoder().encode(JSON.stringify(record))
  const result = hashDocument(bytes)
  assert.equal(result.size, bytes.byteLength)
  assert.ok(result.sha256.startsWith('0x'))
  assert.ok(result.keccak256.startsWith('0x'))
  assert.ok(result.merkleLeaf)
  assert.equal(result.merkleLeaf.courseCode, 'IF2201')
})

test('hashDocument omits the Merkle leaf for non-grade bytes', () => {
  const result = hashDocument(new TextEncoder().encode('not a grade record'))
  assert.equal(result.merkleLeaf, undefined)
})

test('createDid and inspectDid handle did:ethr', () => {
  const did = createDid('0x14dc79964da2c08b23698b3d3cc7ca32193d9955')
  assert.equal(did, 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955')

  const ok = inspectDid(did)
  assert.equal(ok.valid, true)
  assert.equal(ok.address, '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955')

  const bad = inspectDid('did:key:z6Mkha')
  assert.equal(bad.valid, false)
  assert.equal(bad.address, null)

  assert.throws(() => createDid('not-an-address'), /Invalid Ethereum address/)
})

test('verifyProof returns true for a valid proof and false for a tampered one', () => {
  const good = sampleProof()
  assert.equal(verifyProof(good), true)

  const bad: MerkleProofInput = { ...good, leaf: `0x${'0'.repeat(64)}` as Hex }
  assert.equal(verifyProof(bad), false)
})

test('verifyCredential verifies a standalone Merkle proof (object input)', async () => {
  const summary = await verifyCredential(sampleProof() as unknown as Record<string, unknown>)
  assert.equal(summary.format, 'merkle-proof')
  assert.equal(summary.valid, true)
})

test('verifyCredential flags a tampered Merkle proof', async () => {
  const bad = { ...sampleProof(), leaf: `0x${'0'.repeat(64)}` }
  const summary = await verifyCredential(bad as unknown as Record<string, unknown>)
  assert.equal(summary.format, 'merkle-proof')
  assert.equal(summary.valid, false)
})

test('verifyCredential verifies a W3C VC with a did:ethr issuer (string input)', async () => {
  const vc = JSON.stringify({
    '@context': ['https://www.w3.org/ns/credentials/v2'],
    type: ['VerifiableCredential', 'StudentCard'],
    issuer: 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
    credentialSubject: { id: 'did:ethr:0x70997970C51812dc3A010C7d01b50e0d17dc79C8', nim: '2305110001' },
  })
  const summary = await verifyCredential(vc)
  assert.equal(summary.format, 'w3c-vc')
  assert.equal(summary.valid, true)
  assert.equal(summary.issuer, 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955')
})

test('verifyCredential rejects a non-did:ethr issuer', async () => {
  const summary = await verifyCredential(JSON.stringify({ type: ['VerifiableCredential'], issuer: 'did:web:example.org' }))
  assert.equal(summary.format, 'w3c-vc')
  assert.equal(summary.valid, false)
})

test('verifyCredential throws on invalid input', async () => {
  await assert.rejects(() => verifyCredential('this is not json'), /not valid JSON/)
})

test('loadCliConfig returns the defaults merged shape', () => {
  const cfg = loadCliConfig()
  assert.ok(cfg.consortiumRpc)
  assert.ok(cfg.publicRpc)
  assert.equal(typeof cfg.anchorAddress, 'string')
  assert.equal(DEFAULT_CONFIG.format, 'text')
})
