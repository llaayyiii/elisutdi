import assert from 'node:assert/strict'
import { test } from 'node:test'
import { can, canManageFund, canView, navFor, type PortalUser, personaOf } from '../lib/permissions.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const base = { id: 1, login: 'u', name: 'U', program: null, nim: null, agency: null, wallet: null, superadmin: false }
const admin: PortalUser = { ...base, role: 'admin', program: KSA }
const dosen: PortalUser = { ...base, role: 'dosen', program: KSA }
const student: PortalUser = { ...base, role: 'mahasiswa', program: KSA, nim: '2305110002' }
const pddikti: PortalUser = { ...base, role: 'pemerintah', agency: 'PDDIKTI' }
const lldikti: PortalUser = { ...base, role: 'pemerintah', agency: 'LLDIKTI' }

test('personas', () => {
  assert.equal(personaOf('admin'), 'kampus')
  assert.equal(personaOf('dosen'), 'kampus')
  assert.equal(personaOf('mahasiswa'), 'mahasiswa')
  assert.equal(personaOf('pemerintah'), 'pemerintah')
})

test('campus writes are for admins only; dosen reads', () => {
  for (const a of [
    'campus.report',
    'campus.reveal',
    'campus.graduate',
    'diploma.issue',
    'diploma.revoke',
    'card.issue',
    'card.revoke',
  ] as const) {
    assert.ok(can(admin, a), a)
    assert.equal(can(dosen, a), false, a)
    assert.equal(can(student, a), false, a)
    assert.equal(can(pddikti, a), false, a)
  }
  assert.ok(can(dosen, 'campus.read'))
  assert.equal(can({ ...admin, program: null }, 'campus.report'), false)
})

test('queue: every government agency reads, only PDDikti processes', () => {
  assert.ok(can(pddikti, 'queue.process'))
  assert.equal(can(lldikti, 'queue.process'), false)
  assert.ok(can(lldikti, 'queue.read'))
  assert.equal(can(admin, 'queue.read'), false)
  assert.equal(can(student, 'queue.process'), false)
})

test('payments: campus staff read, admins book, publish tariffs and request refunds; a fund is run by its own agency', () => {
  assert.ok(can(dosen, 'payments.read'))
  for (const a of ['payments.book', 'fees.publish', 'refund.request'] as const) {
    assert.ok(can(admin, a), a)
    assert.equal(can(dosen, a), false, a)
    assert.equal(can(pddikti, a), false, a)
    assert.equal(can(student, a), false, a)
  }
  const puslapdik: PortalUser = { ...base, role: 'pemerintah', agency: 'PUSLAPDIK' }
  for (const u of [pddikti, lldikti, puslapdik]) assert.ok(can(u, 'audit.read') && can(u, 'funds.read'))
  assert.ok(canManageFund(puslapdik, { agency: 'PUSLAPDIK' }))
  assert.equal(canManageFund(pddikti, { agency: 'PUSLAPDIK' }), false)
  assert.equal(canManageFund(puslapdik, { agency: null }), false)
  // the provincial funder runs its own fund and only reads Puslapdik's (and the other way round)
  const pemprov: PortalUser = { ...base, role: 'pemerintah', agency: 'PEMPROV' }
  assert.ok(can(pemprov, 'funds.read') && can(pemprov, 'audit.read'))
  assert.ok(canManageFund(pemprov, { agency: 'PEMPROV' }))
  assert.equal(canManageFund(pemprov, { agency: 'PUSLAPDIK' }), false)
  assert.equal(canManageFund(puslapdik, { agency: 'PEMPROV' }), false)
  for (const a of ['queue.process', 'governance.act'] as const) assert.equal(can(pemprov, a), false, a)
  assert.equal(can(admin, 'audit.read'), false)
  assert.ok(canView(student, '/mahasiswa/pembayaran') && canView(student, '/mahasiswa/beasiswa'))
  assert.equal(canView(student, '/pemerintah/pembayaran'), false)
  assert.equal(canView(admin, '/pemerintah/beasiswa'), false)
})

test('objections: campus staff read, admins answer; students file from their own pages', () => {
  assert.ok(can(dosen, 'objection.read') && can(admin, 'objection.read'))
  assert.ok(can(admin, 'objection.respond'))
  for (const u of [dosen, student, pddikti]) assert.equal(can(u, 'objection.respond'), false)
  assert.equal(can(pddikti, 'objection.read'), false)
  assert.ok(canView(dosen, '/kampus/keberatan') && canView(student, '/mahasiswa/keberatan'))
  assert.equal(canView(student, '/kampus/keberatan'), false)
  assert.equal(canView(admin, '/mahasiswa/keberatan'), false)
  assert.ok(navFor(admin).some(i => i.href === '/kampus/keberatan') && navFor(student).some(i => i.href === '/mahasiswa/keberatan'))
})

test('students act only as themselves', () => {
  assert.ok(can(student, 'student.self'))
  assert.equal(can({ ...student, nim: null }, 'student.self'), false)
  assert.equal(can(admin, 'student.self'), false)
})

test('pages per persona', () => {
  assert.ok(canView(admin, '/kampus/pelaporan'))
  assert.ok(canView(dosen, '/kampus/ijazah'))
  assert.equal(canView(admin, '/pemerintah/antrean'), false)
  assert.equal(canView(student, '/kampus/nilai'), false)
  assert.ok(canView(student, '/mahasiswa/ijazah'))
  assert.ok(canView(student, '/mahasiswa/ktm') && canView(dosen, '/kampus/ktm'))
  assert.equal(canView(student, '/kampus/ktm'), false)
  assert.ok(navFor(admin).some(i => i.href === '/kampus/ktm') && navFor(student).some(i => i.href === '/mahasiswa/ktm'))
  assert.equal(canView(pddikti, '/mahasiswa/nilai'), false)
  assert.ok(canView(pddikti, '/pemerintah/status'))
  // identity: the student's own DID page; government sees counts per program only
  assert.ok(canView(student, '/mahasiswa/identitas') && navFor(student).some(i => i.href === '/mahasiswa/identitas'))
  assert.ok(canView(lldikti, '/pemerintah/identitas') && navFor(pddikti).some(i => i.href === '/pemerintah/identitas'))
  assert.equal(canView(admin, '/mahasiswa/identitas') || canView(student, '/pemerintah/identitas'), false)
  assert.ok(can(pddikti, 'identity.stats') && !can(student, 'identity.stats') && !can(admin, 'identity.stats'))
  for (const u of [admin, student, pddikti]) {
    assert.ok(canView(u, '/beranda'))
    assert.ok(canView(u, '/akun'))
    assert.equal(canView(u, '/lainnya'), false)
    for (const item of navFor(u)) assert.ok(canView(u, item.href), `${u.role} ${item.href}`)
  }
})

test('governance: one superadmin (Kemdikti) acts and also processes the PDDikti queue; other government accounts only read', () => {
  const superadmin: PortalUser = { ...base, role: 'pemerintah', agency: 'KEMDIKTI', superadmin: true }
  const puslapdik: PortalUser = { ...base, role: 'pemerintah', agency: 'PUSLAPDIK' }
  assert.ok(can(superadmin, 'governance.act') && can(superadmin, 'governance.read'))
  assert.ok(can(superadmin, 'queue.process'), 'the superadmin does what PDDikti does')
  for (const a of ['audit.read', 'funds.read', 'identity.stats', 'status.read', 'queue.read'] as const) assert.ok(can(superadmin, a), a)
  for (const u of [pddikti, lldikti, puslapdik]) {
    assert.ok(can(u, 'governance.read'))
    assert.equal(can(u, 'governance.act'), false, u.agency ?? '')
  }
  // the flag means nothing on a non-government account
  for (const u of [admin, dosen, student]) {
    assert.equal(can({ ...u, superadmin: true }, 'governance.act'), false)
    assert.equal(can(u, 'governance.read'), false)
  }
  assert.equal(canManageFund(superadmin, { agency: 'PUSLAPDIK' }), false, 'funds stay with their own agency')
  assert.ok(canView(lldikti, '/pemerintah/tata-kelola') && canView(superadmin, '/pemerintah/tata-kelola'))
  assert.equal(canView(admin, '/pemerintah/tata-kelola'), false)
  assert.ok(navFor(lldikti).some(i => i.href === '/pemerintah/tata-kelola'))
})

test('every portal page has a breadcrumb title', async () => {
  const { readdir } = await import('node:fs/promises')
  const { CRUMB_KEYS } = await import('../lib/permissions.ts')
  const root = new URL('../app/(portal)/', import.meta.url)
  const pages = (await readdir(root, { recursive: true }))
    .filter(f => f.endsWith('page.tsx'))
    .map(f => `/${f.replace(/\/?page\.tsx$/, '')}`)
  assert.ok(pages.length > 20)
  for (const page of pages) {
    const covered = Object.keys(CRUMB_KEYS).some(k => page === k || page.startsWith(`${k}/`))
    assert.ok(covered, `${page} has no breadcrumb`)
  }
})
