import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  type CourseDisclosure,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  type DiplomaPackage,
  type DiplomaVC,
  decodeDiplomaPackage,
  didOf,
  disclosureDigest,
  toReportRecord,
  vcHash,
  withProof,
} from '@elise/credentials'
import { buildTree, type GradeRecord, graduationRecord, proofFor } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { diplomaFileName, diplomaSheet, shortLink, splitTitle, transcriptPages } from '../lib/diploma-print.ts'
import { createT, type Locale } from '../lib/i18n/core.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { type Messages, messages } from '../lib/i18n/messages/index.ts'

const i18n = (locale: Locale) => ({ t: createT<Messages>(messages[locale], locale), f: makeFormat(locale) })
const en = i18n('en')

const campus = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
const holder = '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955' as Hex
const programId = keccak256(toHex('KSA/S1-INFORMATIKA'))
const salt = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const NIM = '2305110002'
const sem1: GradeRecord[] = [
  { nim: NIM, salt: salt(1), courseCode: 'IF1101', credits: 3, letterGrade: 'B+', score: '77.00', version: 1 },
  { nim: NIM, salt: salt(1), courseCode: 'IF1102', credits: 2, letterGrade: 'A', score: '90.00', version: 1 },
]
const sem2: GradeRecord[] = [
  { nim: NIM, salt: salt(3), courseCode: 'IF2201', credits: 3, letterGrade: 'B+', score: '76.00', version: 1 },
  graduationRecord(NIM, salt(3), '3.41'),
]
const TITLES: Record<string, string> = { IF1101: 'Algoritma', IF1102: 'Logika', IF2201: 'Struktur Data' }

async function diploma(): Promise<DiplomaPackage> {
  const trees = { 20242: buildTree(sem1), 20251: buildTree(sem2) }
  const disclosures: CourseDisclosure[] = []
  for (const [semesterId, records] of [
    [20251, sem2],
    [20242, sem1],
  ] as const)
    for (const r of records.filter(x => x.courseCode !== 'YUDISIUM'))
      disclosures.push({
        salt: salt(100 + disclosures.length),
        semesterId,
        title: TITLES[r.courseCode]!,
        record: toReportRecord(r),
        proof: proofFor(trees[semesterId].tree, r, programId, semesterId).proof,
      })
  const grad = sem2[1]!
  const graduation = { record: toReportRecord(grad), proof: proofFor(trees[20251].tree, grad, programId, 20251).proof }
  const unsigned: DiplomaVC = {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: 'urn:elise:diploma:test',
    issuer: { id: didOf(campus.address), name: 'Kampus Simulasi A' },
    validFrom: '2026-11-21T03:00:00.000Z',
    credentialSubject: {
      id: didOf(holder),
      name: 'Siti Rahmawati',
      achieved: {
        title: 'Sarjana Komputer (S1 Informatika)',
        awardingBody: 'Kampus Simulasi A',
        semesterId: 20251,
        credits: 8,
        gpa: '3.41',
        courseCount: disclosures.length,
        courseDigests: disclosures.map(disclosureDigest).sort(),
      },
      elise: {
        programId,
        semesterId: 20251,
        sourceRoot: trees[20251].root,
        subject: graduation.record.nimHash,
        sources: [
          { semesterId: 20242, root: trees[20242].root, nimHash: toReportRecord(sem1[0]!).nimHash },
          { semesterId: 20251, root: trees[20251].root, nimHash: graduation.record.nimHash },
        ],
      },
    },
  }
  const vc = withProof(unsigned, campus.address, await campus.signMessage({ message: { raw: vcHash(unsigned) } }))
  return { v: 2, tokenId: 7, vc, disclosures, graduation }
}

test('diplomaSheet: the printed fields come from the signed VC, in English by default', async () => {
  const pkg = await diploma()
  const s = diplomaSheet(pkg, [], 'http://verifier.test/', en)
  assert.equal(s.campus, 'Kampus Simulasi A')
  assert.equal(s.name, 'Siti Rahmawati')
  assert.equal(s.degree, 'Sarjana Komputer')
  assert.equal(s.programme, 'S1 Informatika')
  assert.equal(s.yudisium, 'Odd 2025/2026')
  assert.equal(s.gpa, '3.41')
  assert.equal(s.credits, 8)
  assert.equal(s.issuedOn, 'November 21, 2026')
  assert.equal(s.tokenId, 7)
  assert.match(s.issuer, /^did:ethr:0x/i)
  assert.match(s.issuerShort, /^did:ethr:0x[0-9a-f]{6}…[0-9a-f]{6}$/i)
  assert.equal(s.courseCount, 3)
  assert.deepEqual(s.revealed, [])
  assert.equal(s.hidden, 3)
  assert.match(s.howToVerify, /scan the QR code/)
  assert.equal(diplomaFileName(s, en.t), 'Diploma-Siti-Rahmawati-7.pdf')
})

test('diplomaSheet: Indonesian values and words when printed in Indonesian', async () => {
  const id = i18n('id')
  const s = diplomaSheet(await diploma(), [0], 'http://verifier.test/', id)
  assert.equal(s.yudisium, 'Ganjil 2025/2026')
  assert.equal(s.gpa, '3,41')
  assert.equal(s.issuedOn, '21 November 2026')
  assert.equal(s.revealed[0]?.score, '76,00')
  assert.match(s.howToVerify, /pindai kode QR/)
  assert.equal(diplomaFileName(s, id.t), 'Ijazah-Siti-Rahmawati-7.pdf')
})

test('diplomaSheet: the link and the transcript carry exactly the chosen courses, ordered by semester', async () => {
  const pkg = await diploma()
  // indices 0 (IF2201, 20251) and 2 (IF1102, 20242); duplicates and out-of-range indices are ignored
  const s = diplomaSheet(pkg, [2, 0, 0, 9, -1], 'http://verifier.test', en)
  assert.ok(s.link.startsWith('http://verifier.test/ijazah/#'))
  const shared = decodeDiplomaPackage(s.link)
  assert.deepEqual(shared.disclosures.map(d => d.record.courseCode).sort(), ['IF1102', 'IF2201'])
  assert.deepEqual(
    s.revealed.map(r => `${r.semester} ${r.code} ${r.title} ${r.credits} ${r.letter} ${r.score}`),
    ['Even 2024/2025 IF1102 Logika 2 A 90.00', 'Odd 2025/2026 IF2201 Struktur Data 3 B+ 76.00'],
  )
  assert.equal(s.hidden, 1)
  assert.ok(s.shortLink.startsWith('verifier.test/ijazah/#'))
  assert.ok(s.shortLink.length < 60 && s.shortLink.includes('…'))
  assert.ok(s.link.endsWith(s.shortLink.split('…')[1]!))
})

test('transcriptPages: none without revealed courses, otherwise pages of at most perPage rows', async () => {
  const pkg = await diploma()
  assert.deepEqual(transcriptPages(diplomaSheet(pkg, [], 'http://v/', en)), [])
  const all = diplomaSheet(pkg, [0, 1, 2], 'http://v/', en)
  assert.deepEqual(
    transcriptPages(all, 2).map(p => p.map(r => r.code)),
    [['IF1101', 'IF1102'], ['IF2201']],
  )
  assert.equal(transcriptPages(all).length, 1)
})

test('splitTitle and shortLink', () => {
  assert.deepEqual(splitTitle('Sarjana Komputer (S1 Sistem Informasi)'), { degree: 'Sarjana Komputer', programme: 'S1 Sistem Informasi' })
  assert.deepEqual(splitTitle('S1 Informatika'), { degree: 'S1 Informatika', programme: 'S1 Informatika' })
  assert.equal(shortLink('https://v.id/ijazah/'), 'v.id/ijazah/')
  assert.equal(shortLink('https://v.id/ijazah/#abc'), 'v.id/ijazah/#abc')
  assert.equal(
    shortLink(`https://v.id/ijazah/#${'a'.repeat(10)}${'b'.repeat(30)}${'c'.repeat(6)}`),
    `v.id/ijazah/#${'a'.repeat(10)}…cccccc`,
  )
})
