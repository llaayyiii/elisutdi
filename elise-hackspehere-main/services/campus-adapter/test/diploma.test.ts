import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkDisclosure, recordLeaf, vcHash, verifyMerkle, withProof } from '@elise/credentials'
import { buildTree, YUDISIUM } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type AgreedReport, buildTranscript, diplomaVc, transcriptSemesters } from '../src/diploma.ts'
import { buildSnapshot, type SiakadStudent } from '../src/snapshot.ts'
import { openStore } from '../src/store.ts'

const P = 'KSA/S1-INFORMATIKA'
const programId = keccak256(toHex(P))
const NIM = '2305110002'
const student: SiakadStudent = {
  nim: NIM,
  name: 'Siti Rahmawati',
  program: P,
  grades: [
    {
      semester: 20242,
      courseCode: 'IF1101',
      courseName: 'Algoritma dan Pemrograman',
      credits: 3,
      letter: 'B+',
      score: '78.00',
      version: 1,
    },
    { semester: 20251, courseCode: 'IF2201', courseName: 'Struktur Data', credits: 3, letter: 'B+', score: '76.00', version: 1 },
    { semester: 20251, courseCode: 'IF2202', courseName: 'Basis Data', credits: 3, letter: 'B', score: '70.00', version: 1 },
  ],
  graduation: { semester: 20251, gpa: '3.20' },
  profile: {
    email: 'siti.rahmawati@mhs.kampus-a.example',
    prodi: 'Informatika',
    fakultas: 'Fakultas Ilmu Komputer',
    jenjang: 'S1',
    angkatan: '2023',
    status: 'lulus',
  },
}
const other = { nim: '2305110003', courseCode: 'IF2201', credits: 3, letter: 'C+', score: '62.00', version: 1 }

/** Agreed reports as the campus snapshot code would have produced them. */
function reports(s: SiakadStudent = student, graduated = true) {
  const store = openStore(':memory:')
  return [20242, 20251].map((semester): AgreedReport => {
    const grades = [
      ...s.grades.filter(g => g.semester === semester).map(g => ({ ...g, nim: s.nim })),
      ...(semester === 20251 ? [other] : []),
    ]
    const grads = semester === 20251 && graduated && s.graduation ? [{ nim: s.nim, semester, gpa: s.graduation.gpa }] : []
    const records = buildSnapshot(grades, grads, nim => store.saltFor(P, semester, nim))
    return { semester, root: buildTree(records).root, records }
  })
}

let n = 0
const newSalt = () => `0x${(++n).toString(16).padStart(64, '0')}` as Hex

test('transcript semesters: every graded semester up to graduation, plus the graduation semester', () => {
  assert.deepEqual(transcriptSemesters(student, 20251), [20242, 20251])
  assert.deepEqual(transcriptSemesters(student, 20242), [20242])
  assert.deepEqual(transcriptSemesters({ ...student, grades: student.grades.slice(0, 1) }, 20251), [20242, 20251])
})

test('transcript from agreed reports: disclosures with proofs, sources, yudisium proof', () => {
  const reps = reports()
  const t = buildTranscript({ student, graduationSemester: 20251, reports: reps, programId, newSalt })
  assert.deepEqual(
    t.disclosures.map(d => [d.semesterId, d.record.courseCode, d.title]),
    [
      [20242, 'IF1101', 'Algoritma dan Pemrograman'],
      [20251, 'IF2201', 'Struktur Data'],
      [20251, 'IF2202', 'Basis Data'],
    ],
  )
  assert.equal(new Set(t.disclosures.map(d => d.salt)).size, 3)
  assert.equal(t.credits, 9)
  assert.equal(t.gpa, '3.20')
  assert.deepEqual(
    t.sources.map(s => [s.semesterId, s.root]),
    reps.map(r => [r.semester, r.root]),
  )
  for (const d of t.disclosures) assert.ok(verifyMerkle(reps.find(r => r.semester === d.semesterId)!.root, recordLeaf(d.record), d.proof))
  assert.equal(t.graduation.record.courseCode, YUDISIUM)
  assert.equal(t.graduation.record.scoreX100, 320)
  assert.equal(t.graduation.record.nimHash, t.sources[1]!.nimHash)
  assert.ok(verifyMerkle(reps[1]!.root, recordLeaf(t.graduation.record), t.graduation.proof))
})

test('transcript refuses: missing agreed report, live edits, yudisium not in the report, GPA mismatch', () => {
  const build = (s: SiakadStudent, reps: AgreedReport[]) => () =>
    buildTranscript({ student: s, graduationSemester: 20251, reports: reps, programId, newSalt })
  assert.throws(build(student, reports().slice(1)), /Semester 20242 belum punya laporan yang terverifikasi/)
  const edited = { ...student, grades: student.grades.map((g, i) => (i === 2 ? { ...g, score: '81.00', letter: 'A-', version: 2 } : g)) }
  assert.throws(build(edited, reports()), /semester 20251 berbeda/)
  const extra = { ...student, grades: [...student.grades, { ...student.grades[0]!, courseCode: 'IF1199', courseName: 'Baru' }] }
  assert.throws(build(extra, reports()), /semester 20242 berbeda/)
  assert.throws(build(student, reports(student, false)), /Yudisium 2305110002 belum ada/)
  assert.throws(build({ ...student, graduation: { semester: 20251, gpa: '3.50' } }, reports()), /IPK yudisium/)
  const broken = reports()
  broken[0]!.root = `0x${'0'.repeat(64)}`
  assert.throws(build(student, broken), (e: Error & { status?: number }) => e.status === 500)
})

test('VC v2: no grades in the signed body, digests match the disclosures, signature recovers', async () => {
  const reps = reports()
  const t = buildTranscript({ student, graduationSemester: 20251, reports: reps, programId, newSalt })
  const campus = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')
  const holder = '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955'
  const unsigned = diplomaVc({
    id: 'urn:uuid:test',
    issuer: campus.address,
    campusName: 'Kampus Simulasi A',
    programTitle: 'Sarjana Komputer',
    programId,
    graduationSemester: 20251,
    holder,
    studentName: student.name,
    transcript: t,
    issuedAt: new Date('2026-11-21T00:00:00Z'),
  })
  const body = JSON.stringify(unsigned)
  for (const g of student.grades) assert.ok(!body.includes(g.courseCode), `${g.courseCode} must not appear in the VC`)
  assert.ok(!body.includes(NIM))
  const { achieved, elise } = unsigned.credentialSubject
  assert.equal(achieved.courseCount, 3)
  assert.equal(achieved.gpa, '3.20')
  assert.equal(elise.sourceRoot, reps[1]!.root)
  assert.equal(elise.subject, t.graduation.record.nimHash)
  assert.equal(unsigned.credentialSubject.id, `did:ethr:${holder}`)
  const vc = withProof(unsigned, campus.address, await campus.signMessage({ message: { raw: vcHash(unsigned) } }))
  for (const d of t.disclosures) assert.equal(checkDisclosure(vc, d).ok, true)
})
