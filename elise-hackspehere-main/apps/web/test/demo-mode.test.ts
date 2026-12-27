import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  demoAudit,
  demoCards,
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
