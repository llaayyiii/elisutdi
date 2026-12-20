import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_FIELDS, cardClaims, cardHash, recordLeaf, verifyMerkle } from '@elise/credentials'
import { buildTree, contextRecord, contextSalt, type GradeRecord, graduationRecord, nimHash } from '@elise/hashing'
import { type Hex, keccak256, toHex } from 'viem'
import { cardStatusOf, cardValues, findEnrolment, semesterEnd, sha256Of, validityFrom } from '../src/cards.ts'
import type { AgreedReport } from '../src/diploma.ts'
import type { SiakadStudent } from '../src/snapshot.ts'

const P = 'KSA/S1-INFORMATIKA'
const programId = keccak256(toHex(P))
const at = (iso: string) => Date.parse(iso) / 1000
const salt = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex

const dimas: SiakadStudent = {
  nim: '2305110003',
  name: 'Dimas Pratama',
  program: P,
  grades: [
    { semester: 20242, courseCode: 'IF1101', courseName: 'Algoritma', credits: 3, letter: 'C+', score: '64.00', version: 1 },
    { semester: 20251, courseCode: 'IF2201', courseName: 'Struktur Data', credits: 3, letter: 'C+', score: '62.00', version: 1 },
  ],
  graduation: null,
  profile: {
    email: 'dimas.pratama@mhs.kampus-a.example',
    prodi: 'Informatika',
    fakultas: 'Fakultas Ilmu Komputer',
    jenjang: 'S1',
    angkatan: '2023',
    status: 'aktif',
  },
}

test('semesterEnd: ganjil ends 31 January, genap 31 July, at the last second WIB', () => {
  const endJan27 = at('2027-01-31T23:59:59+07:00')
  assert.equal(semesterEnd(at('2026-11-21T10:00:00+07:00')), endJan27)
  assert.equal(semesterEnd(at('2026-08-01T00:00:00+07:00')), endJan27)
  assert.equal(semesterEnd(at('2027-01-15T00:00:00+07:00')), endJan27)
  assert.equal(semesterEnd(at('2027-02-01T00:00:00+07:00')), at('2027-07-31T23:59:59+07:00'))
  assert.equal(semesterEnd(at('2027-07-31T23:00:00+07:00')), at('2027-07-31T23:59:59+07:00'))
  // the first second after a semester ends belongs to the next one: that is how a renewal moves on
  assert.equal(semesterEnd(endJan27 + 1), at('2027-07-31T23:59:59+07:00'))
  // 31 January 23:30 WIB is still 31 January even though it is already the 31st in UTC too
  assert.equal(semesterEnd(at('2027-01-31T16:30:00Z')), endJan27)
})

test('validityFrom never passes the bound the registry enforces', () => {
  const now = at('2026-11-21T10:00:00+07:00')
  assert.equal(validityFrom(now, now + 365 * 86400), at('2027-01-31T23:59:59+07:00'))
  assert.equal(validityFrom(now, now + 30 * 86400), now + 30 * 86400)
})

test('card values come from SIAKAD; the photo only as its SHA-256; no birth date, NIK or address', () => {
  const photo = new TextEncoder().encode('<svg/>')
  const v = cardValues(dimas, sha256Of(photo))
  assert.deepEqual(Object.keys(v), [...CARD_FIELDS])
  assert.match(v.foto, /^0x[0-9a-f]{64}$/)
  assert.equal(v.email, 'dimas.pratama@mhs.kampus-a.example')
  const claims = cardClaims({
    programId,
    issuer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    issuerName: 'Kampus Simulasi A',
    holder: '0xdD2FD4581271e230360230F9337D5c0430Bf44C0',
    status: 'aktif',
    disclosures: CARD_FIELDS.map((field, i) => ({ field, salt: `0x${(i + 1).toString(16).padStart(32, '0')}` as Hex, value: v[field] })),
  })
  assert.ok(!JSON.stringify(claims).includes('Dimas'), 'the signed claims hold digests, not values')
  assert.match(cardHash(claims), /^0x[0-9a-f]{64}$/)
})

test('only aktif and cuti students get a card', () => {
  assert.deepEqual(
    ['aktif', 'cuti', 'keluar', 'lulus'].map(s => cardStatusOf(s as SiakadStudent['profile']['status'])),
    ['aktif', 'cuti', null, null],
  )
})

test('findEnrolment picks the newest agreed semester with the reserved record of its context, never a grade or YUDISIUM', async () => {
  const rec = (nim: string, s: number, code: string): GradeRecord => ({
    nim,
    salt: salt(s),
    courseCode: code,
    credits: 3,
    letterGrade: 'B',
    score: '70.00',
    version: 1,
  })
  const reports: Record<number, GradeRecord[]> = {
    20242: [rec('2305110003', 1, 'IF1101'), rec('2305110002', 2, 'IF1101'), contextRecord('2305110003', salt(1), 'card')],
    20251: [
      rec('2305110003', 3, 'IF2201'),
      rec('2305110002', 4, 'IF2201'),
      graduationRecord('2305110002', salt(4), '3.40'),
      contextRecord('2305110003', salt(3), 'card'),
      contextRecord('2305110003', salt(3), 'fund'),
    ],
  }
  const agreed = async (semester: number): Promise<AgreedReport> => {
    const records = reports[semester]
    if (!records) throw new Error('belum SELARAS')
    return { semester, root: buildTree(records).root, records }
  }
  const e = await findEnrolment(dimas, programId, agreed)
  assert.equal(e.semester, 20251)
  assert.equal(e.record.courseCode, '@KTM')
  assert.equal(e.record.nimHash, nimHash('2305110003', contextSalt(salt(3), 'card')))
  assert.notEqual(e.record.nimHash, nimHash('2305110003', salt(3)), 'not the NIM hash of the grade leaves')
  assert.ok(verifyMerkle(buildTree(reports[20251] as GradeRecord[]).root, recordLeaf(e.record), e.proof))
  const fund = await findEnrolment(dimas, programId, agreed, 0, 'fund')
  assert.equal(fund.record.courseCode, '@DANA')
  assert.notEqual(fund.record.nimHash, e.record.nimHash)

  // newest semester not agreed yet → falls back to the previous one
  const older = await findEnrolment(dimas, programId, async s => (s === 20251 ? Promise.reject(new Error('SELISIH')) : agreed(s)))
  assert.equal(older.semester, 20242)
  // a renewal may not go back before the card's current basis
  await assert.rejects(
    findEnrolment(dimas, programId, async s => (s === 20251 ? Promise.reject(new Error('SELISIH')) : agreed(s)), 20251),
    /semester 20251 atau sesudahnya/,
  )
  // a student whose only record in the semester is the yudisium is not enrolled there
  const graduateOnly = { ...dimas, nim: '2305110009', grades: [{ ...dimas.grades[1]!, semester: 20251 }] }
  reports[20251]?.push(graduationRecord('2305110009', salt(9), '3.00'))
  await assert.rejects(findEnrolment(graduateOnly, programId, agreed), /Belum ada laporan terverifikasi/)
})
