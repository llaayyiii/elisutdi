import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_REVEALED, encodeCardPackage, encodeDiplomaPackage, selectDisclosures, shareCard } from '@elise/credentials'
import {
  demoAudit,
  demoCardDetail,
  demoCards,
  demoDiplomaDetail,
  demoDiplomas,
  demoDocuments,
  demoFees,
  demoGovernanceView,
  demoGrades,
  demoLedger,
  demoObjections,
  demoQueue,
  demoSiakadStudents,
  KSA,
  KSB,
} from '../lib/demo-mode.ts'
import { decideDemoPhoto, demoPhotoFileResponse, listDemoPhotos, uploadDemoPhoto } from '../lib/demo-photos.ts'
import { demoVerifyLink, lookupDemoCard, lookupDemoDiploma, parseCardFieldsParam, parseCoursesParam } from '../lib/demo-verify.ts'
import type { PortalUser } from '../lib/permissions.ts'

const adminKsa: PortalUser = {
  id: 1,
  login: 'admin.ksa',
  name: 'Admin Prodi Informatika',
  role: 'admin',
  program: KSA,
  nim: null,
  agency: null,
  wallet: null,
  superadmin: false,
}
const siti: PortalUser = {
  id: 2,
  login: '2305110002',
  name: 'Siti Rahmawati',
  role: 'mahasiswa',
  program: KSA,
  nim: '2305110002',
  agency: null,
  wallet: '0x2546BcD3c84621e976D8185a91A922aE77ECEc30',
  superadmin: false,
}

test('demo fallback dataset covers campus, student, and government modules consistently', () => {
  assert.ok(demoSiakadStudents(KSA).length >= 3)
  assert.ok(demoSiakadStudents(KSB).length >= 2)
  assert.ok(demoGrades(KSA, 20251).grades.length > 0)
  assert.ok(demoGrades(KSA, 20242).graduations.length === 1)
  assert.equal(demoDiplomas(adminKsa).length, 1)
  assert.equal(demoDiplomas(siti)[0]?.nim, '2305110002')
  const diploma = demoDiplomaDetail(siti, 1)
  assert.equal(diploma.ok, true)
  if (diploma.ok) {
    assert.ok(encodeDiplomaPackage(selectDisclosures(diploma.data.package, [])).length > 20)
    assert.ok(encodeDiplomaPackage(selectDisclosures(diploma.data.package, [0, 1])).length > 20)
  }
  const dimas: PortalUser = { ...siti, id: 3, login: '2305110003', nim: '2305110003', name: 'Dimas Pratama' }
  const card = demoCardDetail(dimas, 1)
  assert.equal(card.ok, true)
  if (card.ok) {
    assert.ok(encodeCardPackage(shareCard(card.data.package, DEFAULT_REVEALED)).length > 20)
    assert.equal(card.data.package.claims.issuer.length, 42)
  }
  assert.ok(demoCards(adminKsa).length >= 1)
  assert.ok(demoDocuments(KSA).length >= 1)
  assert.ok(demoObjections(adminKsa).length >= 1)
  assert.ok(demoLedger(adminKsa).length >= 4)
  assert.equal(
    demoLedger(siti).every(r => r.record?.nim === '2305110002'),
    true,
  )
  assert.ok(demoFees().length >= 3)
  assert.ok(demoAudit().length >= 3)
  assert.ok(demoQueue().length >= 2)
  const gov = demoGovernanceView()
  assert.equal(gov.ok, true)
  if (gov.ok) assert.ok(gov.report.proposals.length >= 2)
})

test('demo QR verification links stay short, filter allowed fields, and resolve demo credentials', () => {
  const link = demoVerifyLink('https://elisutdi.vercel.app/', 'ijazah', 1, { courses: ['IF4101', 'IF3204'] })
  assert.equal(link, 'https://elisutdi.vercel.app/verifikasi/demo/ijazah/1?c=IF4101%2CIF3204')
  assert.ok(link.length < 100)
  assert.deepEqual(parseCoursesParam('IF4101,FAKE99', ['IF4101', 'IF3204']), ['IF4101'])
  assert.deepEqual(parseCardFieldsParam('nama,nim,bogus'), ['nama', 'nim'])
  assert.equal(lookupDemoDiploma(1)?.nim, '2305110002')
  assert.equal(lookupDemoDiploma(99), null)
  assert.equal(lookupDemoCard(1)?.nim, '2305110003')
  assert.equal(lookupDemoCard(3)?.state, 'DICABUT')
})

test('demo pas foto flow: upload, privacy isolation, preview, and admin approval', async () => {
  const prevSecret = process.env.ELISE_SESSION_SECRET
  process.env.ELISE_SESSION_SECRET = 'x'.repeat(32)
  try {
    const file = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: 'image/jpeg' })
    const uploaded = await uploadDemoPhoto(siti, file)
    assert.equal(uploaded.ok, true)
    if (!uploaded.ok) return
    assert.equal(uploaded.data.state, 'pending')

    const ownList = await listDemoPhotos(siti)
    assert.ok(ownList.some(p => p.id === uploaded.data.id))

    const other: PortalUser = { ...siti, id: 9, login: '2305110001', nim: '2305110001', name: 'Ahmad Fauzi' }
    assert.equal(await demoPhotoFileResponse(other, uploaded.data.id), null, 'another student cannot read Siti photo')
    assert.ok(await demoPhotoFileResponse(siti, uploaded.data.id), 'owner can read own photo')
    assert.ok(await demoPhotoFileResponse(adminKsa, uploaded.data.id), 'program admin can read photo')

    const approved = await decideDemoPhoto(adminKsa, uploaded.data.id, 'approved')
    assert.equal(approved.ok, true)
    if (approved.ok) assert.equal(approved.data.state, 'approved')
  } finally {
    if (prevSecret === undefined) delete process.env.ELISE_SESSION_SECRET
    else process.env.ELISE_SESSION_SECRET = prevSecret
  }
})
