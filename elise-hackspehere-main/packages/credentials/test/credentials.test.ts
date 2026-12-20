import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTree, type GradeRecord, graduationRecord, proofFor } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  addressOfDid,
  type CourseDisclosure,
  canonicalJson,
  checkDisclosure,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  type DiplomaChainReads,
  type DiplomaPackage,
  type DiplomaVC,
  decodeDiplomaPackage,
  didOf,
  diplomaPackageOf,
  disclosureDigest,
  encodeDiplomaPackage,
  recordLeaf,
  recoverIssuer,
  selectDisclosures,
  toReportRecord,
  vcHash,
  verifyDiplomaPackage,
  verifyMerkle,
  withProof,
} from '../src/index.ts'

const campus = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const rotated = privateKeyToAccount('0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6')
const holder = '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955' as Hex
const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
const salt = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const NIM = '2305110002'

const sem1: GradeRecord[] = [
  { nim: NIM, salt: salt(1), courseCode: 'IF1101', credits: 3, letterGrade: 'B+', score: '77.00', version: 1 },
  { nim: NIM, salt: salt(1), courseCode: 'IF1102', credits: 2, letterGrade: 'A', score: '90.00', version: 1 },
  { nim: '2305110003', salt: salt(2), courseCode: 'IF1101', credits: 3, letterGrade: 'C', score: '56.00', version: 1 },
]
const sem2: GradeRecord[] = [
  { nim: NIM, salt: salt(3), courseCode: 'IF2201', credits: 3, letterGrade: 'B+', score: '76.00', version: 1 },
  { nim: '2305110003', salt: salt(4), courseCode: 'IF2201', credits: 3, letterGrade: 'C+', score: '62.00', version: 1 },
  graduationRecord(NIM, salt(3), '3.41'),
]
const TITLES: Record<string, string> = { IF1101: 'Algoritma', IF1102: 'Logika', IF2201: 'Struktur Data' }

async function makeDiploma() {
  const trees = { 20242: buildTree(sem1), 20251: buildTree(sem2) }
  const disclosures: CourseDisclosure[] = []
  for (const [semesterId, records] of [
    [20242, sem1],
    [20251, sem2],
  ] as const) {
    const { tree } = trees[semesterId]
    for (const r of records.filter(x => x.nim === NIM && x.courseCode !== 'YUDISIUM'))
      disclosures.push({
        salt: salt(100 + disclosures.length),
        semesterId,
        title: TITLES[r.courseCode]!,
        record: toReportRecord(r),
        proof: proofFor(tree, r, programId, semesterId).proof,
      })
  }
  const grad = sem2[2]!
  const graduation = { record: toReportRecord(grad), proof: proofFor(trees[20251].tree, grad, programId, 20251).proof }
  const sources = [
    { semesterId: 20242, root: trees[20242].root, nimHash: toReportRecord(sem1[0]!).nimHash },
    { semesterId: 20251, root: trees[20251].root, nimHash: graduation.record.nimHash },
  ]
  const unsigned: DiplomaVC = {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: 'urn:elise:diploma:test',
    issuer: { id: didOf(campus.address), name: 'Kampus Simulasi A' },
    validFrom: '2026-11-21T00:00:00.000Z',
    credentialSubject: {
      id: didOf(holder),
      name: 'Siti Rahmawati',
      achieved: {
        title: 'S1 Informatika',
        awardingBody: 'Kampus Simulasi A',
        semesterId: 20251,
        credits: 8,
        gpa: '3.41',
        courseCount: disclosures.length,
        courseDigests: disclosures.map(disclosureDigest).sort(),
      },
      elise: { programId, semesterId: 20251, sourceRoot: trees[20251].root, subject: graduation.record.nimHash, sources },
    },
  }
  const vc = withProof(unsigned, campus.address, await campus.signMessage({ message: { raw: vcHash(unsigned) } }))
  const pkg: DiplomaPackage = { v: 2, tokenId: 1, vc, disclosures, graduation }
  const reads: DiplomaChainReads = {
    credential: {
      credentialHash: vcHash(vc),
      programId,
      sourceRoot: trees[20251].root,
      reasonHash: salt(0),
      subject: graduation.record.nimHash,
      issuer: campus.address,
      semesterId: 20251,
      revoked: false,
    },
    owner: holder,
    programIssuer: campus.address,
    histories: sources.map(s => ({
      semesterId: s.semesterId,
      issuerRoots: [salt(9), s.root],
      authorityRoots: [s.root],
      alignedRoot: s.root,
    })),
    anchored: { state: 'proven', blockNumber: 42n, credentialHash: vcHash(vc), owner: holder, issuer: campus.address, revoked: false },
  }
  return { pkg, reads }
}

const statusOf = (r: Awaited<ReturnType<typeof verifyDiplomaPackage>>) => Object.fromEntries(r.checks.map(c => [c.id, c.status]))
const clone = <T>(v: T): T => structuredClone(v)

test('vcHash: canonical JSON ignores key order and the proof block; any field change changes it', async () => {
  const { pkg } = await makeDiploma()
  assert.equal(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: 3 } }), '{"a":{"c":3,"d":[2,{"x":0,"y":1}]},"b":1}')
  const reverse = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(reverse)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v)
              .reverse()
              .map(([k, x]) => [k, reverse(x)]),
          )
        : v
  const reordered = reverse(pkg.vc) as DiplomaVC
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(pkg.vc))
  assert.equal(vcHash(reordered), vcHash(pkg.vc))
  const { proof: _p, ...unsigned } = pkg.vc
  assert.equal(vcHash(unsigned as DiplomaVC), vcHash(pkg.vc))
  const edited = clone(pkg.vc)
  edited.credentialSubject.achieved.gpa = '3.99'
  assert.notEqual(vcHash(edited), vcHash(pkg.vc))
})

test('recoverIssuer: EIP-191 over vcHash returns the signing campus key', async () => {
  const { pkg } = await makeDiploma()
  assert.equal(await recoverIssuer(pkg.vc), campus.address)
  const edited = clone(pkg.vc)
  edited.credentialSubject.name = 'Orang Lain'
  assert.notEqual(await recoverIssuer(edited), campus.address)
  const { proof: _p, ...unsigned } = pkg.vc
  await assert.rejects(recoverIssuer(unsigned as DiplomaVC), /tanpa tanda tangan/)
})

test('did:ethr helpers', () => {
  assert.equal(didOf(holder.toLowerCase()), `did:ethr:${holder}`)
  assert.equal(addressOfDid(`did:ethr:${holder.toLowerCase()}`), holder)
  assert.equal(addressOfDid(`did:ethr:elise:${holder}`), holder)
  assert.equal(addressOfDid('did:web:example.com'), null)
  assert.equal(addressOfDid('did:ethr:0x1234'), null)
})

test('verifyMerkle matches the StandardMerkleTree proofs of @elise/hashing', () => {
  const { tree, root } = buildTree(sem2)
  for (const r of sem2) {
    const p = proofFor(tree, r, programId, 20251)
    const leaf = recordLeaf(toReportRecord(r))
    assert.equal(verifyMerkle(root, leaf, p.proof), true)
    assert.equal(verifyMerkle(buildTree(sem1).root, leaf, p.proof), false)
  }
  assert.equal(
    verifyMerkle(root, recordLeaf({ ...toReportRecord(sem2[0]!), scoreX100: 9900 }), proofFor(tree, sem2[0]!, programId, 20251).proof),
    false,
  )
  assert.equal(verifyMerkle(root, root, ['0xzz' as Hex]), false)
})

test('checkDisclosure: signed digest, owner, semester and proof', async () => {
  const { pkg } = await makeDiploma()
  for (const d of pkg.disclosures) assert.equal(checkDisclosure(pkg.vc, d).ok, true)
  const d = pkg.disclosures[0]!
  const fail = (x: CourseDisclosure) => {
    const r = checkDisclosure(pkg.vc, x)
    return r.ok ? '' : r.reason
  }
  assert.match(fail({ ...d, record: { ...d.record, letterGrade: 'A', scoreX100: 9500 } }), /tidak termasuk/)
  assert.match(fail({ ...d, title: 'Kalkulus' }), /tidak termasuk/)
  assert.match(fail({ ...d, salt: salt(999) }), /tidak termasuk/)
  // a disclosure the campus signed, but whose semester isn't listed / belongs to someone else
  const vc = clone(pkg.vc)
  vc.credentialSubject.elise.sources = vc.credentialSubject.elise.sources.filter(s => s.semesterId !== d.semesterId)
  assert.match((checkDisclosure(vc, d) as { reason: string }).reason, /tidak tercantum/)
  const vc2 = clone(pkg.vc)
  vc2.credentialSubject.elise.sources[0]!.nimHash = salt(5)
  assert.match((checkDisclosure(vc2, d) as { reason: string }).reason, /mahasiswa lain/)
  assert.match(fail({ ...d, proof: d.proof.slice(1) }), /bukti Merkle/)
})

test('package: a link rebuilds the exact signed package from the chain record; selection and malformed input', async () => {
  const { pkg, reads } = await makeDiploma()
  const token = { credential: reads.credential!, owner: reads.owner! }
  const two = selectDisclosures(pkg, [0, 2])
  assert.deepEqual(
    two.disclosures.map(d => d.record.courseCode),
    ['IF1101', 'IF2201'],
  )
  const s = encodeDiplomaPackage(two)
  assert.match(s, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  const shared = decodeDiplomaPackage(`https://verifier.example/ijazah#${s}`)
  assert.deepEqual(decodeDiplomaPackage(s), shared)
  const rebuilt = diplomaPackageOf(shared, token)
  assert.deepEqual(rebuilt, two)
  assert.equal(vcHash(rebuilt.vc), reads.credential!.credentialHash)
  // nothing the chain knows travels in the link
  for (const v of [programId, holder, campus.address, reads.credential!.sourceRoot, reads.credential!.subject])
    assert.equal(atob(s.split('.')[0]!.replaceAll('-', '+').replaceAll('_', '/')).includes(v.slice(2)), false)

  // a token that does not exist rebuilds with zeros (verification stops at `found`)
  assert.equal(diplomaPackageOf(shared, null).vc.credentialSubject.elise.programId, `0x${'0'.repeat(64)}`)

  assert.throws(() => decodeDiplomaPackage('bukan-paket'), /Bukan paket/)
  const v2 = btoa(JSON.stringify({ v: 2, tokenId: 1 })).replaceAll('=', '')
  assert.throws(() => decodeDiplomaPackage(v2), /Versi paket ijazah tidak dikenal: 2/)
  assert.throws(() => decodeDiplomaPackage(s.slice(0, -4)), /tidak lengkap/)
  assert.throws(() => decodeDiplomaPackage(`${s}AAAA`), /tidak lengkap/)
  assert.throws(() => decodeDiplomaPackage(s.split('.')[0]!), /tidak lengkap/)
  assert.throws(() => decodeDiplomaPackage(encodeDiplomaPackage({ ...two, tokenId: 0 })), /tidak lengkap/)
  // a package that does not have the shape of an ELISE diploma cannot be shared compactly
  const odd = clone(two)
  odd.vc.type = ['VerifiableCredential']
  assert.throws(() => encodeDiplomaPackage(odd), /tidak bisa dibagikan/)
})

test('package: the link fits a QR code (≤ 2,953 characters) with few courses open, on a 480-record report', async () => {
  // 40 students × 6 courses per semester (Merkle proofs of depth 8), 2 semesters, 6 courses
  const many = (semester: number, own: GradeRecord[]) => [
    ...own,
    ...Array.from({ length: 240 }, (_, i) => ({
      nim: `23051${String(1000 + i).padStart(5, '0')}`,
      salt: salt(5000 + semester + i),
      courseCode: `IF${semester}${i % 6}`,
      credits: 3,
      letterGrade: 'B',
      score: '70.00',
      version: 1,
    })),
  ]
  const own1 = [0, 1, 2].map(i => ({ ...sem1[0]!, courseCode: `IF110${i}`, credits: 3 }))
  const own2 = [0, 1, 2].map(i => ({ ...sem2[0]!, courseCode: `IF220${i}`, credits: 3 }))
  const grad = sem2[2]!
  const t1 = buildTree(many(1, own1))
  const t2 = buildTree([...many(2, own2), grad])
  const disclosures: CourseDisclosure[] = [
    ...own1.map((r, i) => ({ r, i, sem: 20242, t: t1.tree })),
    ...own2.map((r, i) => ({ r, i: i + 3, sem: 20251, t: t2.tree })),
  ].map(({ r, i, sem, t }) => ({
    salt: salt(300 + i),
    semesterId: sem,
    title: 'Pemrograman Berorientasi Objek',
    record: toReportRecord(r),
    proof: proofFor(t, r, programId, sem).proof,
  }))
  const graduation = { record: toReportRecord(grad), proof: proofFor(t2.tree, grad, programId, 20251).proof }
  const unsigned: DiplomaVC = {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: 'urn:uuid:5f0c1d2e-8a7b-4c3d-9e1f-0a1b2c3d4e5f',
    issuer: { id: didOf(campus.address), name: 'Universitas Simulasi Nusantara' },
    validFrom: '2026-11-21T11:49:12.345Z',
    credentialSubject: {
      id: didOf(holder),
      name: 'Siti Rahmawati Putri',
      achieved: {
        title: 'Sarjana Komputer (S1 Informatika)',
        awardingBody: 'Universitas Simulasi Nusantara',
        semesterId: 20251,
        credits: 18,
        gpa: '3.41',
        courseCount: 6,
        courseDigests: disclosures.map(disclosureDigest).sort(),
      },
      elise: {
        programId,
        semesterId: 20251,
        sourceRoot: t2.root,
        subject: graduation.record.nimHash,
        sources: [
          { semesterId: 20242, root: t1.root, nimHash: disclosures[0]!.record.nimHash },
          { semesterId: 20251, root: t2.root, nimHash: graduation.record.nimHash },
        ],
      },
    },
  }
  const vc = withProof(unsigned, campus.address, await campus.signMessage({ message: { raw: vcHash(unsigned) } }))
  const pkg: DiplomaPackage = { v: 2, tokenId: 12345, vc, disclosures, graduation }
  const link = (keep: number[]) => `https://verifikasi.elise.go.id/ijazah/#${encodeDiplomaPackage(selectDisclosures(pkg, keep))}`
  const sizes = [[], [0, 4], [0, 1, 2, 3, 4]].map(k => link(k).length)
  // every opened course adds its salt and Merkle proof (~470 characters at this depth), so a link with many courses
  // open is shared as a link rather than a QR; the e2e diploma test checks all 5 demo courses fit
  assert.ok(sizes[0]! < 1300, `0 MK: ${sizes[0]}`)
  assert.ok(sizes[1]! <= 2953, `2 MK: ${sizes[1]}`)
  assert.ok(sizes[2]! > sizes[1]!)
  const token = {
    credential: {
      credentialHash: vcHash(vc),
      programId,
      sourceRoot: t2.root,
      reasonHash: salt(0),
      subject: graduation.record.nimHash,
      issuer: campus.address,
      semesterId: 20251,
      revoked: false,
    },
    owner: holder,
  }
  for (const k of [[], [0, 4], [0, 1, 2, 3, 4, 5]]) {
    const rebuilt = diplomaPackageOf(decodeDiplomaPackage(link(k)), token)
    assert.equal(vcHash(rebuilt.vc), vcHash(vc))
    assert.deepEqual(rebuilt, selectDisclosures(pkg, k))
  }
})

test('verifyDiplomaPackage: a genuine package passes every check', async () => {
  const { pkg, reads } = await makeDiploma()
  const r = await verifyDiplomaPackage(selectDisclosures(pkg, [0, 2]), reads)
  assert.equal(r.valid, true, JSON.stringify(r.checks, null, 1))
  assert.equal(r.outcome, 'valid')
  assert.equal(r.provisional, false)
  assert.deepEqual(new Set(Object.values(statusOf(r))), new Set(['ok']))
  assert.equal(r.checks.length, 12)
  assert.equal(r.hiddenCourses, 1)
  assert.deepEqual(
    r.disclosures.map(d => [d.courseCode, d.ok]),
    [
      ['IF1101', true],
      ['IF2201', true],
    ],
  )
})

test('verifyDiplomaPackage: tampering is caught by the matching check', async () => {
  const { pkg, reads } = await makeDiploma()

  const grade = clone(pkg)
  grade.disclosures[1]!.record.letterGrade = 'E'
  let r = await verifyDiplomaPackage(grade, reads)
  assert.equal(r.valid, false)
  assert.equal(statusOf(r).disclosures, 'fail')
  assert.equal(statusOf(r).credentialHash, 'ok')

  const gpa = clone(pkg)
  gpa.vc.credentialSubject.achieved.gpa = '3.95'
  r = await verifyDiplomaPackage(gpa, reads)
  assert.equal(r.valid, false)
  assert.equal(statusOf(r).credentialHash, 'fail')
  assert.equal(statusOf(r).issuer, 'fail')
  assert.equal(statusOf(r).gpa, 'fail')
  assert.equal(statusOf(r).anchored, 'fail')

  // re-signed by another key: hash and signature agree with each other, not with the chain
  const { proof: _p, ...unsigned } = gpa.vc
  const forged = {
    ...gpa,
    vc: withProof(unsigned as DiplomaVC, rotated.address, await rotated.signMessage({ message: { raw: vcHash(gpa.vc) } })),
  }
  r = await verifyDiplomaPackage(forged, reads)
  assert.equal(statusOf(r).issuer, 'fail')

  const grad = clone(pkg)
  grad.graduation.record.scoreX100 = 395
  assert.equal(statusOf(await verifyDiplomaPackage(grad, reads)).gpa, 'fail')
})

test('verifyDiplomaPackage: chain state decides revoked, holder, sources, rotation and anchoring', async () => {
  const { pkg, reads } = await makeDiploma()
  const run = async (patch: (x: DiplomaChainReads) => void) => {
    const x = clone(reads)
    patch(x)
    return verifyDiplomaPackage(pkg, x)
  }
  let r = await run(x => (x.credential!.revoked = true))
  assert.equal(r.valid, false)
  assert.equal(r.outcome, 'revoked')
  assert.equal(statusOf(r).notRevoked, 'fail')

  r = await run(x => (x.owner = rotated.address))
  assert.equal(statusOf(r).holder, 'fail')

  r = await run(x => (x.histories[0]!.authorityRoots = [salt(7)]))
  assert.equal(statusOf(r).sources, 'fail')
  assert.match(r.checks.find(c => c.id === 'sources')!.detail, /20242/)

  r = await run(x => (x.credential!.subject = salt(8)))
  assert.equal(statusOf(r).graduation, 'fail')

  // warnings keep the diploma valid
  r = await run(x => {
    x.programIssuer = rotated.address
    x.histories[1]!.alignedRoot = salt(6)
    x.anchored = {
      state: 'proven',
      blockNumber: 3n,
      credentialHash: salt(0),
      owner: `0x${'0'.repeat(40)}`,
      issuer: `0x${'0'.repeat(40)}`,
      revoked: false,
    }
  })
  assert.equal(r.valid, true)
  assert.deepEqual([statusOf(r).issuerCurrent, statusOf(r).sourcesCurrent, statusOf(r).anchored], ['warn', 'warn', 'warn'])
  // not yet covered by the latest anchor: no failure, but only provisional
  assert.equal(r.outcome, 'provisional')
  assert.equal(r.provisional, true)

  r = await run(
    x =>
      (x.anchored = {
        state: 'proven',
        blockNumber: 50n,
        credentialHash: vcHash(pkg.vc),
        owner: holder,
        issuer: campus.address,
        revoked: true,
      }),
  )
  assert.equal(statusOf(r).anchored, 'fail') // the RPC hides a revocation the anchored state shows
  assert.equal(r.outcome, 'invalid')
  assert.equal(r.provisional, false)

  // the anchored proof could not be made: never fully verified
  r = await run(x => (x.anchored = { state: 'unavailable', reason: 'jaringan publik tidak bisa dihubungi' }))
  assert.equal(r.valid, true)
  assert.equal(statusOf(r).anchored, 'warn')
  assert.equal(r.outcome, 'provisional')

  r = await run(x => delete x.anchored)
  assert.equal(statusOf(r).anchored, undefined)
  assert.equal(r.outcome, 'provisional') // without the anchored proof, the RPC's answer alone

  // minted after the last anchor, but proven at a block 3 of 4 pinned validators sealed: still provisional, with evidence
  const notYet = { state: 'proven' as const, blockNumber: 3n, credentialHash: salt(0), owner: holder, issuer: holder, revoked: false }
  const seal = {
    state: 'sealed' as const,
    signers: ['Kemdikti', 'LLDIKTI', 'PTS'].map((name, i) => ({ address: `0x${String(i + 1).repeat(40)}` as Hex, name })),
    total: 4,
    quorum: 3,
  }
  const atSealed = {
    state: 'proven' as const,
    basis: 'sealed' as const,
    blockNumber: 9n,
    seal,
    credentialHash: vcHash(pkg.vc),
    owner: holder,
    issuer: campus.address,
    revoked: false,
  }
  r = await run(x => {
    x.anchored = notYet
    x.sealed = atSealed
  })
  assert.equal(r.outcome, 'provisional')
  assert.equal(statusOf(r).sealed, 'ok')
  assert.match(
    r.checks.find(c => c.id === 'sealed')!.detail,
    /ditandatangani 3 dari 4 validator konsorsium \(Kemdikti, LLDIKTI dan PTS\) di blok #9/i,
  )
  assert.deepEqual(r.trail.sealed, { state: 'proven', basis: 'sealed', blockNumber: 9n, seal, holds: true })
  // a sealed block with something else in the slot is no evidence
  r = await run(x => {
    x.anchored = notYet
    x.sealed = { ...atSealed, revoked: true }
  })
  assert.equal(statusOf(r).sealed, 'warn')
  assert.equal(r.outcome, 'provisional')
  // a development chain: no seals to check, said plainly, never a failure
  r = await run(x => {
    x.anchored = notYet
    x.sealed = { state: 'unavailable', reason: 'seal check not possible', seal: { state: 'notApplicable', reason: 'dev' } }
  })
  assert.equal(statusOf(r).sealed, 'warn')
  assert.match(r.checks.find(c => c.id === 'sealed')!.detail, /tidak berlaku \(chain pengembangan\)/)
  assert.equal(r.valid, true)

  r = await run(x => {
    x.credential = null
    x.owner = null
  })
  assert.equal(r.valid, false)
  assert.equal(r.outcome, 'notFound')
  assert.deepEqual(
    r.checks.map(c => c.id),
    ['found'],
  )
})

test('verifyDiplomaPackage and checkDisclosure in English', async () => {
  const { pkg, reads } = await makeDiploma()
  const r = await verifyDiplomaPackage(selectDisclosures(pkg, [0]), reads, 'en')
  assert.equal(r.valid, true)
  assert.match(r.checks.find(c => c.id === 'notRevoked')!.detail, /^Never revoked$/)
  assert.match(r.checks.find(c => c.id === 'disclosures')!.detail, /^1 revealed courses match/)
  const d = pkg.disclosures[0]!
  const vc = clone(pkg.vc)
  vc.credentialSubject.elise.sources[0]!.nimHash = salt(5)
  const bad = checkDisclosure(vc, d, 'en')
  assert.equal(bad.ok, false)
})
