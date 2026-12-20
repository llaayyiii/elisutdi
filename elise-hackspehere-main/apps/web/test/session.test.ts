import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { WALLET_CONTEXTS } from '@elise/hashing/contexts'
import { DEMO_ACCOUNTS, demoContextWallets, openDb, seedDemo } from '../lib/db.ts'
import { hashPassword, verifyPassword } from '../lib/password.ts'
import { readSession, SESSION_TTL_SEC, sessionMatches, signSession } from '../lib/session.ts'
import { LIMITS, throttleKeys, throttleState } from '../lib/throttle.ts'

const SECRET = 's'.repeat(40)
const T = 1_800_000_000

test('session cookie round-trips and expires', () => {
  const v = signSession(SECRET, 7, 3, T)
  assert.deepEqual(readSession(SECRET, v, T + 10), { uid: 7, ver: 3, iat: T, exp: T + SESSION_TTL_SEC })
  assert.equal(readSession(SECRET, v, T + SESSION_TTL_SEC), null)
  assert.equal(readSession(SECRET, undefined, T), null)
})

test('session cookie: wrong secret, tampering and junk are refused', () => {
  const v = signSession(SECRET, 7, 3, T)
  assert.equal(readSession('x'.repeat(40), v, T), null)
  const [body, sig] = v.split('.') as [string, string]
  const forged = Buffer.from(JSON.stringify({ uid: 1, ver: 3, iat: T, exp: T + 999 })).toString('base64url')
  assert.equal(readSession(SECRET, `${forged}.${sig}`, T), null)
  assert.equal(readSession(SECRET, `${body}.${sig}.x`, T), null)
  assert.equal(readSession(SECRET, `${body}`, T), null)
  assert.equal(readSession(SECRET, 'a.b', T), null)
})

test('raising the session version revokes earlier cookies', () => {
  const db = openDb(':memory:')
  const id = db.createUser({ login: 'admin.ksa', name: 'A', role: 'admin', program: 'KSA/S1-INFORMATIKA', passwordHash: 'x' })
  const user = db.userById(id)!
  const cookie = readSession(SECRET, signSession(SECRET, id, user.session_version, T), T)!
  assert.ok(sessionMatches(cookie, user))
  db.bumpSessionVersion(id)
  assert.equal(sessionMatches(cookie, db.userById(id)!), false)
  db.setPassword(id, 'y')
  assert.equal(db.userById(id)!.session_version, user.session_version + 2)
  assert.equal(sessionMatches(cookie, { ...user, id: id + 1 }), false)
})

test('scrypt passwords: right one verifies, wrong one and malformed hashes do not', async () => {
  const h = await hashPassword('kata-sandi-rahasia')
  assert.match(h, /^scrypt\$16384\$8\$1\$/)
  assert.ok(await verifyPassword('kata-sandi-rahasia', h))
  assert.equal(await verifyPassword('kata-sandi-lain', h), false)
  assert.equal(await verifyPassword('x', 'bukan-hash'), false)
  assert.notEqual(await hashPassword('kata-sandi-rahasia'), h)
})

test('login throttling: locks after the limit inside the window, frees as attempts age out', () => {
  const lim = LIMITS.login
  const fails = Array.from({ length: lim.max - 1 }, (_, i) => T + i)
  assert.equal(throttleState(fails, T + 10, lim).locked, false)
  const locked = throttleState([...fails, T + 10], T + 11, lim)
  assert.ok(locked.locked)
  assert.equal(locked.retryAfterSec, lim.windowSec - 11)
  assert.equal(throttleState([...fails, T + 10], T + lim.windowSec + 1, lim).locked, false)
  assert.deepEqual(throttleKeys(' Admin.KSA ', '10.0.0.1'), { login: 'login:admin.ksa', ip: 'ip:10.0.0.1' })
})

test('failed attempts are stored per key and can be cleared', () => {
  const db = openDb(':memory:')
  db.recordFailure(['login:a', 'ip:1'], T)
  db.recordFailure(['login:a', 'ip:1'], T + 1)
  assert.deepEqual(db.failures('login:a', T - 1), [T, T + 1])
  db.clearFailures('login:a')
  assert.deepEqual(db.failures('login:a', 0), [])
  assert.equal(db.failures('ip:1', 0).length, 2)
  db.pruneFailures(T + 1)
  assert.equal(db.failures('ip:1', 0).length, 0)
})

test('demo accounts: seeded once, logins are case-insensitive, account rules enforced', () => {
  const db = openDb(':memory:')
  seedDemo(db, 'h')
  seedDemo(db, 'h')
  assert.equal(db.count(), DEMO_ACCOUNTS.length)
  assert.equal(db.userByLogin('ADMIN.KSA')?.role, 'admin')
  // each context of a demo student's wallet has its own address, all different from the wallet itself
  const siti = db.userByLogin('2305110002')
  assert.equal(siti?.wallet, '0x2546BcD3c84621e976D8185a91A922aE77ECEc30')
  const contexts = db.contextWallets(siti?.id ?? 0)
  assert.deepEqual(Object.keys(contexts).sort(), [...WALLET_CONTEXTS].sort())
  assert.deepEqual(contexts, demoContextWallets('2305110002', 'KSA/S1-INFORMATIKA'))
  assert.equal(new Set([siti?.wallet, ...Object.values(contexts)]).size, WALLET_CONTEXTS.length + 1)
  assert.equal(db.walletOf('KSA/S1-INFORMATIKA', '2305110002', 'diploma'), contexts.diploma)
  assert.equal(db.walletByNim('2305110002', 'fund'), contexts.fund)
  // an account registered before per-context addresses existed keeps working with its one wallet
  const old = db.createUser({
    login: 'lama',
    name: 'Lama',
    role: 'mahasiswa',
    program: 'KSA/S1-INFORMATIKA',
    nim: '2305119999',
    wallet: '0x0000000000000000000000000000000000000001',
    passwordHash: 'h',
  })
  assert.equal(db.walletOf('KSA/S1-INFORMATIKA', '2305119999', 'card'), '0x0000000000000000000000000000000000000001')
  assert.deepEqual(db.contextWallets(old), {})
  assert.throws(() => db.createUser({ login: 'x', name: 'x', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', passwordHash: 'h' }))
  assert.throws(() => db.createUser({ login: 'y', name: 'y', role: 'dosen', passwordHash: 'h' }))
  assert.throws(() => db.createUser({ login: 'z', name: 'z', role: 'pemerintah', passwordHash: 'h' }))
})

test('a database made before the superadmin existed is migrated once, keeping ids, and gets the superadmin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'elise-portal-db-'))
  try {
    const old = new DatabaseSync(join(dir, 'portal.db'))
    old.exec(`
      create table users(
        id integer primary key autoincrement, login text not null unique collate nocase, name text not null,
        role text not null check (role in ('admin','dosen','mahasiswa','pemerintah')), program text, nim text,
        agency text check (agency is null or agency in ('PDDIKTI','LLDIKTI','PUSLAPDIK')), wallet text,
        password_hash text not null, session_version integer not null default 1, created_at text not null);
      insert into users(login, name, role, agency, password_hash, session_version, created_at)
        values ('pddikti', 'Petugas PDDikti', 'pemerintah', 'PDDIKTI', 'h', 4, '2026-01-01');`)
    old.close()

    const db = openDb(dir)
    const pddikti = db.userByLogin('pddikti')
    assert.equal(pddikti?.id, 1)
    assert.equal(pddikti?.session_version, 4, 'existing sessions stay valid')
    assert.equal(pddikti?.superadmin, false)
    seedDemo(db, 'h')
    const superadmin = db.userByLogin('superadmin')
    assert.equal(superadmin?.agency, 'KEMDIKTI')
    assert.equal(superadmin?.superadmin, true)
    db.close()
    const again = openDb(dir) // second open: nothing to migrate
    assert.equal(again.userByLogin('superadmin')?.superadmin, true)
    assert.throws(() => again.createUser({ login: 'x', name: 'X', role: 'admin', program: 'P', superadmin: true, passwordHash: 'h' }))
    again.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.ok(DEMO_ACCOUNTS.some(a => a.login === 'superadmin' && a.superadmin && a.agency === 'KEMDIKTI'))
})
