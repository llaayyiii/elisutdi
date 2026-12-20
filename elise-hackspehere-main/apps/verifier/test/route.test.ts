import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type CardPackage,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  type DiplomaPackage,
  encodeCardPackage,
  encodeDiplomaPackage,
  encodeGradePackage,
  encodeKwitansi,
  type GradePackage,
} from '@elise/credentials'
import { appRoot, detectPackage, fragmentOf, linkFor, resolveView, viewOfPath } from '../src/lib/route.ts'

const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as `0x${string}`
const grade: GradePackage = {
  t: 'nilai',
  v: 1,
  programId: h(1),
  semesterId: 20251,
  record: { nimHash: h(2), courseCode: 'IF2201', credits: 3, letterGrade: 'B+', scoreX100: 7600, version: 1 },
  proof: [h(3)],
}
const issuer = 'did:ethr:0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const diploma: DiplomaPackage = {
  v: 2,
  tokenId: 1,
  vc: {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: 'urn:uuid:1',
    issuer: { id: issuer, name: 'Kampus Simulasi A' },
    validFrom: '2026-11-21T00:00:00.000Z',
    credentialSubject: {
      id: 'did:ethr:0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
      name: 'Siti',
      achieved: {
        title: 'S1 Informatika',
        awardingBody: 'Kampus Simulasi A',
        semesterId: 20251,
        credits: 0,
        gpa: '3.41',
        courseCount: 0,
        courseDigests: [],
      },
      elise: {
        programId: h(1),
        semesterId: 20251,
        sourceRoot: h(4),
        subject: h(2),
        sources: [{ semesterId: 20251, root: h(4), nimHash: h(2) }],
      },
    },
    proof: {
      type: 'EcdsaSecp256k1RecoverySignature2020',
      created: '2026-11-21T00:00:00.000Z',
      verificationMethod: `${issuer}#controller`,
      proofPurpose: 'assertionMethod',
      proofValue: `0x${'ab'.repeat(65)}`,
    },
  },
  disclosures: [],
  graduation: {
    record: { nimHash: h(2), courseCode: 'YUDISIUM', credits: 0, letterGrade: 'LULUS', scoreX100: 341, version: 1 },
    proof: [],
  },
}

test('viewOfPath and appRoot for every page, at the domain root and under a subpath', () => {
  for (const [path, view, root] of [
    ['/', 'beranda', '/'],
    ['/index.html', 'beranda', '/'],
    ['/nilai/', 'nilai', '/'],
    ['/ijazah', 'ijazah', '/'],
    ['/dokumen/index.html', 'dokumen', '/'],
    ['/kwitansi/', 'kwitansi', '/'],
    ['/ktm/', 'ktm', '/'],
    ['/v/ktm/index.html', 'ktm', '/v/'],
    ['/verifikasi/', 'beranda', '/verifikasi/'],
    ['/verifikasi/ijazah/', 'ijazah', '/verifikasi/'],
    ['/a/b/nilai/index.html', 'nilai', '/a/b/'],
    ['/nilaiku/', 'beranda', '/nilaiku/'],
  ] as const) {
    assert.equal(viewOfPath(path), view, path)
    assert.equal(appRoot(path), root, path)
  }
})

test('linkFor builds page links with the package as fragment', () => {
  assert.equal(linkFor('/v/', 'beranda'), '/v/')
  assert.equal(linkFor('/v/', 'dokumen'), '/v/dokumen/')
  assert.equal(linkFor('/', 'ijazah', 'abc'), '/ijazah/#abc')
})

test('fragmentOf takes the part after # of a link, or the whole input', () => {
  assert.equal(fragmentOf('  https://x.example/ijazah/#abc  '), 'abc')
  assert.equal(fragmentOf('abc'), 'abc')
  assert.equal(fragmentOf('https://x.example/ijazah/#'), '')
})

test('detectPackage recognises grade and diploma packages in links and bare fragments', () => {
  const g = encodeGradePackage(grade)
  const d = encodeDiplomaPackage(diploma)
  assert.deepEqual(detectPackage(`https://verif.example/nilai/#${g}`), { kind: 'nilai', fragment: g })
  assert.deepEqual(detectPackage(d), { kind: 'ijazah', fragment: d })
  // a diploma link opened on the grade page is still a diploma
  assert.deepEqual(detectPackage(`https://verif.example/nilai/#${d}`), { kind: 'ijazah', fragment: d })
})

test('detectPackage explains empty, garbage and unsupported input', () => {
  assert.match((detectPackage('') as { message: string }).message, /^Paste the proof link/)
  assert.match((detectPackage('', 'id') as { message: string }).message, /Tempel tautan/)
  assert.match(
    (detectPackage('https://contoh.example/#bukan-paket') as { message: string }).message,
    /not an ELISE grade, diploma, receipt or student ID card proof/,
  )
  assert.match(
    (detectPackage('https://contoh.example/#bukan-paket', 'id') as { message: string }).message,
    /bukan bukti nilai, ijazah, kwitansi, atau KTM ELISE/,
  )
  const unknownVersion = Buffer.from(JSON.stringify({ v: 1, tokenId: 1 })).toString('base64url')
  assert.match((detectPackage(unknownVersion) as { message: string }).message, /Unknown diploma link version: 1/)
  assert.match((detectPackage(unknownVersion, 'id') as { message: string }).message, /Versi paket ijazah tidak dikenal: 1/)
})

test('resolveView: a recognised package in the fragment wins over the page', () => {
  assert.equal(resolveView('/nilai/', `#${encodeDiplomaPackage(diploma)}`), 'ijazah')
  assert.equal(resolveView('/', encodeGradePackage(grade)), 'nilai')
  assert.equal(resolveView('/ijazah/', '#rusak'), 'ijazah')
  assert.equal(resolveView('/dokumen/', ''), 'dokumen')
  const kwitansi = encodeKwitansi({
    t: 'kwitansi',
    v: 1,
    kind: 'pembayaran',
    payment: {
      program: 'KSA/S1-INFORMATIKA',
      nim: '2305110002',
      semester: 20251,
      payer: 'MAHASISWA',
      feeType: 'UKT',
      amount: 1,
      paidAt: 1,
      ref: h(9),
    },
  })
  assert.equal(resolveView('/', `#${kwitansi}`), 'kwitansi')
  assert.deepEqual(detectPackage(`https://v/kwitansi/#${kwitansi}`), { kind: 'kwitansi', fragment: kwitansi })
})

test('a KTM package is recognised on any page and opens the KTM view', () => {
  const card: CardPackage = {
    t: 'ktm',
    v: 1,
    cardId: 3,
    issuerName: 'Kampus Simulasi A',
    status: 'aktif',
    signature: `0x${'11'.repeat(65)}`,
    entries: (['nama', 'nim', 'email', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto'] as const).map((field, i) =>
      field === 'nama' ? { field, salt: `0x${'22'.repeat(16)}` as `0x${string}`, value: 'Dimas Pratama' } : { field, digest: h(i + 10) },
    ),
  }
  const k = encodeCardPackage(card)
  assert.deepEqual(detectPackage(`https://v/ktm/#${k}`), { kind: 'ktm', fragment: k })
  assert.equal(resolveView('/ijazah/', `#${k}`), 'ktm')
  assert.equal(linkFor('/', 'ktm', k), `/ktm/#${k}`)
  const broken = Buffer.from(JSON.stringify({ t: 'ktm', v: 1, id: 3 })).toString('base64url')
  assert.match((detectPackage(broken) as { message: string }).message, /The student card link is incomplete/)
  assert.match((detectPackage(broken, 'id') as { message: string }).message, /Paket KTM tidak lengkap/)
})
