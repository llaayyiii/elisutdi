import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkTokenHash, openDb } from '../lib/db.ts'
import { can, canView, navFor, navGroupsFor, type PortalUser } from '../lib/permissions.ts'
import { checkNewAccount, mayManage, passwordLinkPath } from '../lib/staff.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const base = { login: 'u', name: 'U', program: null, nim: null, agency: null, wallet: null, superadmin: false }
const admin: PortalUser = { ...base, id: 1, role: 'admin', program: KSA }
const dosen: PortalUser = { ...base, id: 2, role: 'dosen', program: KSA }
const student: PortalUser = { ...base, id: 3, role: 'mahasiswa', program: KSA, nim: '2305110002' }
const superadmin: PortalUser = { ...base, id: 4, role: 'pemerintah', agency: 'KEMDIKTI', superadmin: true }
const pddikti: PortalUser = { ...base, id: 5, role: 'pemerintah', agency: 'PDDIKTI' }

test('new accounts: login and name rules; roles limited to what the caller may give', () => {
  assert.deepEqual(checkNewAccount({ login: ' Dosen.Budi ', name: ' Budi   Santoso ', role: 'dosen' }), {
    ok: true,
    login: 'dosen.budi',
    name: 'Budi Santoso',
    role: 'dosen',
  })
  for (const login of ['ab', '.budi', 'budi santoso', 'budi@kampus', 'x'.repeat(41), '2305110009'])
    assert.equal(checkNewAccount({ login, name: 'Budi', role: 'dosen' }).ok, false, login)
  assert.equal(checkNewAccount({ login: 'budi', name: 'B', role: 'dosen' }).ok, false)
  assert.equal(checkNewAccount({ login: 'budi', name: 'Budi', role: 'mahasiswa' }).ok, false)
  assert.equal(checkNewAccount({ login: 'budi', name: 'Budi', role: 'pemerintah' }).ok, false)
  assert.equal(checkNewAccount({ login: 'admin.ksc', name: 'Admin', role: 'dosen' }, ['admin']).ok, false)
  assert.equal(passwordLinkPath('abc'), '/atur-sandi#abc')
})

test('a campus admin manages the other staff of its own program only', () => {
  assert.ok(mayManage(admin, { id: 9, role: 'dosen', program: KSA }))
  assert.ok(mayManage(admin, { id: 9, role: 'admin', program: KSA }))
  assert.equal(mayManage(admin, { id: 1, role: 'admin', program: KSA }), false, 'not itself')
  assert.equal(mayManage(admin, { id: 9, role: 'dosen', program: KSB }), false, 'not another program')
  assert.equal(mayManage(admin, { id: 9, role: 'mahasiswa', program: KSA }), false, 'not students')
  assert.equal(mayManage(dosen, { id: 9, role: 'dosen', program: KSA }), false, 'dosen read only')
  assert.equal(mayManage(superadmin, { id: 9, role: 'dosen', program: KSA }), false)
})

test('permissions and menus: staff, import and photo review for campus admins; onboarding for the superadmin', () => {
  for (const a of ['staff.manage', 'grades.import', 'photo.review'] as const) {
    assert.ok(can(admin, a), a)
    for (const u of [dosen, student, superadmin, pddikti]) assert.equal(can(u, a), false, `${u.role} ${a}`)
  }
  assert.ok(can(superadmin, 'programs.onboard'))
  for (const u of [admin, dosen, pddikti]) assert.equal(can(u, 'programs.onboard'), false)
  assert.ok(canView(admin, '/kampus/pengguna'))
  assert.equal(canView(dosen, '/kampus/pengguna'), false)
  assert.ok(canView(dosen, '/kampus/nilai'))
  assert.ok(canView(superadmin, '/pemerintah/prodi') && canView(superadmin, '/pemerintah/prodi/periksa'))
  assert.equal(canView(pddikti, '/pemerintah/prodi/periksa'), false)
  assert.ok(navFor(admin).some(i => i.href === '/kampus/pengguna'))
  assert.equal(
    navFor(dosen).some(i => i.href === '/kampus/pengguna'),
    false,
  )
  assert.equal(
    navGroupsFor(dosen).some(g => g.items.length === 0),
    false,
    'a group left empty is dropped',
  )
  assert.ok(navFor(superadmin).some(i => i.href === '/pemerintah/prodi'))
  assert.equal(
    navFor(pddikti).some(i => i.href === '/pemerintah/prodi'),
    false,
  )
})

test('one-time password links: stored as a hash, single use, newest only, expiring, not for inactive accounts', () => {
  const db = openDb(':memory:')
  const id = db.createUser({
    login: 'dosen.baru',
    name: 'Dosen Baru',
    role: 'dosen',
    program: KSA,
    passwordHash: 'x',
    createdBy: 'admin.ksa',
  })
  const row = db.userById(id)
  assert.equal(row?.active, true)
  assert.equal(row?.created_by, 'admin.ksa')
  const now = 1_900_000_000
  const first = db.createPasswordLink(id, 'setup', 'admin.ksa', now)
  assert.match(first, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(db.passwordLink(first, now)?.user.login, 'dosen.baru')
  // a second link replaces the first
  const second = db.createPasswordLink(id, 'reset', 'admin.ksa', now)
  assert.equal(db.passwordLink(first, now), null)
  assert.equal(db.passwordLink(second, now)?.purpose, 'reset')
  assert.equal(db.openLinkOf(id, now)?.purpose, 'reset')
  // expired
  assert.equal(db.passwordLink(second, now + 72 * 3600), null)
  assert.equal(db.consumePasswordLink(second, 'h', now + 72 * 3600), null)
  // used once: password set, sessions bumped, link gone
  const version = db.userById(id)?.session_version as number
  const used = db.consumePasswordLink(second, 'scrypt$new', now + 10)
  assert.equal(used?.password_hash, 'scrypt$new')
  assert.equal(used?.session_version, version + 1)
  assert.equal(db.consumePasswordLink(second, 'scrypt$again', now + 11), null)
  assert.equal(db.openLinkOf(id, now + 11), null)
  // an inactive account can't use a link, and deactivating ends its sessions
  const third = db.createPasswordLink(id, 'reset', 'admin.ksa', now + 20)
  db.setActive(id, false)
  assert.equal(db.userById(id)?.active, false)
  assert.equal(db.userById(id)?.session_version, version + 2)
  assert.equal(db.passwordLink(third, now + 21), null)
  assert.equal(db.consumePasswordLink(third, 'h', now + 21), null)
  db.setActive(id, true)
  assert.equal(
    db
      .staffOf(KSA)
      .map(u => u.login)
      .join(),
    'dosen.baru',
  )
  assert.equal(db.staffOf(KSB).length, 0)
  assert.notEqual(linkTokenHash(third), third)
  db.close()
})
