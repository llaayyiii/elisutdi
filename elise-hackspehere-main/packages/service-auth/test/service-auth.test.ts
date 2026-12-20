import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import {
  assertSecret,
  authenticate,
  bearerToken,
  campusAudience,
  GOVERNANCE_AUDIENCE,
  hasPermission,
  isStaffOf,
  isStudent,
  MAX_TTL_SEC,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
  signServiceToken,
  verifyServiceToken,
} from '../src/index.ts'

const SECRET = 'a'.repeat(40)
const OTHER = 'b'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'
const aud = campusAudience(KSA)
const admin = { sub: 'admin.ksa', role: 'admin' as const, program: KSA, aud }
const T = 1_800_000_000

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url')
/** A token with arbitrary header/claims, correctly signed. */
function forge(header: unknown, claims: unknown, secret = SECRET) {
  const body = `${b64(header)}.${b64(claims)}`
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}

test('a signed token verifies and carries its claims', () => {
  const token = signServiceToken(SECRET, admin, { now: T })
  const v = verifyServiceToken(token, { secret: SECRET, audience: aud, now: T + 10 })
  assert.ok(v.ok)
  assert.equal(v.claims.sub, 'admin.ksa')
  assert.equal(v.claims.role, 'admin')
  assert.equal(v.claims.program, KSA)
  assert.equal(v.claims.exp - v.claims.iat, 60)
  assert.equal(v.claims.nim, undefined)
})

test('wrong secret, tampered payload or signature are refused', () => {
  const token = signServiceToken(SECRET, admin, { now: T })
  assert.deepEqual(verifyServiceToken(token, { secret: OTHER, audience: aud, now: T }), {
    ok: false,
    reason: 'tanda tangan token tidak valid',
  })
  const [h, p, s] = token.split('.') as [string, string, string]
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
  const tampered = `${h}.${b64({ ...claims, role: 'pemerintah' })}.${s}`
  assert.equal(verifyServiceToken(tampered, { secret: SECRET, audience: aud, now: T }).ok, false)
  assert.equal(verifyServiceToken(`${h}.${p}.${s.slice(0, -2)}`, { secret: SECRET, audience: aud, now: T }).ok, false)
  assert.equal(verifyServiceToken('abc', { secret: SECRET, audience: aud, now: T }).ok, false)
  assert.equal(verifyServiceToken('', { secret: SECRET, audience: aud, now: T }).ok, false)
})

test('audience must match exactly', () => {
  const token = signServiceToken(SECRET, admin, { now: T })
  const v = verifyServiceToken(token, { secret: SECRET, audience: campusAudience('KSB/S1-SISTEM-INFORMASI'), now: T })
  assert.deepEqual(v, { ok: false, reason: 'token bukan untuk layanan ini' })
})

test('expiry, clock skew and lifetime limits', () => {
  const token = signServiceToken(SECRET, admin, { now: T, ttlSec: 30 })
  assert.ok(verifyServiceToken(token, { secret: SECRET, audience: aud, now: T + 32 }).ok) // within skew
  assert.deepEqual(verifyServiceToken(token, { secret: SECRET, audience: aud, now: T + 36 }), { ok: false, reason: 'token kedaluwarsa' })
  assert.deepEqual(verifyServiceToken(token, { secret: SECRET, audience: aud, now: T - 60 }), {
    ok: false,
    reason: 'token dari masa depan',
  })
  assert.throws(() => signServiceToken(SECRET, admin, { ttlSec: MAX_TTL_SEC + 1 }))
  const long = forge({ alg: 'HS256' }, { ...admin, iat: T, exp: T + 3600, jti: 'x' })
  assert.deepEqual(verifyServiceToken(long, { secret: SECRET, audience: aud, now: T }), {
    ok: false,
    reason: 'masa berlaku token terlalu panjang',
  })
})

test('only HS256 is accepted, even when correctly signed', () => {
  const none = forge({ alg: 'none' }, { ...admin, iat: T, exp: T + 60, jti: 'x' })
  assert.deepEqual(verifyServiceToken(none, { secret: SECRET, audience: aud, now: T }), {
    ok: false,
    reason: 'algoritma token tidak diterima',
  })
})

test('claim shape: campus roles need a program, students also a NIM; unknown roles refused', () => {
  const base = { sub: 'x', iat: T, exp: T + 60, jti: 'j', aud }
  const check = (claims: object) =>
    verifyServiceToken(forge({ alg: 'HS256' }, { ...base, ...claims }), { secret: SECRET, audience: aud, now: T })
  assert.equal(check({ role: 'admin' }).ok, false)
  assert.equal(check({ role: 'mahasiswa', program: KSA }).ok, false)
  assert.ok(check({ role: 'mahasiswa', program: KSA, nim: '2305110002' }).ok)
  assert.ok(check({ role: 'pemerintah' }).ok)
  assert.equal(check({ role: 'root' }).ok, false)
  assert.equal(check({ role: 'pemerintah', sub: '' }).ok, false)
})

test('short secrets are a configuration error', () => {
  assert.throws(() => signServiceToken('short', admin), /minimal/)
  assert.throws(() => verifyServiceToken('a.b.c', { secret: 'short', audience: aud }), /minimal/)
  assert.throws(() => assertSecret('short'), /minimal 32/)
  assertSecret(SECRET)
})

test('secretFromEnv: missing or short SERVICE_AUTH_SECRET stops the service at start', () => {
  assert.throws(() => secretFromEnv({}, 'campus-adapter'), /SERVICE_AUTH_SECRET belum di-set; campus-adapter/)
  assert.throws(() => secretFromEnv({ SERVICE_AUTH_SECRET: '   ' }, 'x'), /belum di-set/)
  assert.throws(() => secretFromEnv({ SERVICE_AUTH_SECRET: 'pendek' }, 'x'), /minimal 32/)
  assert.equal(secretFromEnv({ SERVICE_AUTH_SECRET: ` ${SECRET} ` }, 'x'), SECRET)
})

test('bearer header parsing and authenticate()', () => {
  assert.equal(bearerToken(undefined), null)
  assert.equal(bearerToken('Basic abc'), null)
  assert.equal(bearerToken('Bearer a.b.c'), 'a.b.c')
  const token = signServiceToken(SECRET, admin)
  assert.equal(authenticate(`Bearer ${token}`, { secret: SECRET, audience: aud }).sub, 'admin.ksa')
  assert.throws(
    () => authenticate(undefined, { secret: SECRET, audience: aud }),
    (e: unknown) => e instanceof ServiceAuthError && e.status === 401,
  )
  assert.throws(
    () => authenticate(`Bearer ${token}`, { secret: OTHER, audience: aud }),
    (e: unknown) => e instanceof ServiceAuthError && e.status === 401,
  )
})

test('permission helpers', () => {
  const c = (o: Partial<ServiceClaims>) => ({ sub: 's', aud, iat: T, exp: T + 60, jti: 'j', role: 'admin', ...o }) as ServiceClaims
  assert.ok(isStaffOf(c({ program: KSA }), KSA))
  assert.ok(!isStaffOf(c({ program: 'KSB/S1-SISTEM-INFORMASI' }), KSA))
  assert.ok(!isStaffOf(c({ role: 'dosen', program: KSA }), KSA, ['admin']))
  assert.ok(isStudent(c({ role: 'mahasiswa', program: KSA, nim: '1' }), KSA, '1'))
  assert.ok(!isStudent(c({ role: 'mahasiswa', program: KSA, nim: '1' }), KSA, '2'))
  assert.ok(!isStudent(c({ role: 'admin', program: KSA, nim: '1' }), KSA, '1'))
})

test('extra permissions: only known ones, only for government accounts', () => {
  const sa = { sub: 'superadmin', role: 'pemerintah' as const, perms: ['superadmin' as const], aud: GOVERNANCE_AUDIENCE }
  const v = verifyServiceToken(signServiceToken(SECRET, sa, { now: T }), { secret: SECRET, audience: GOVERNANCE_AUDIENCE, now: T })
  assert.ok(v.ok)
  assert.deepEqual(v.claims.perms, ['superadmin'])
  assert.ok(hasPermission(v.claims, 'superadmin'))

  const plain = verifyServiceToken(signServiceToken(SECRET, { sub: 'lldikti', role: 'pemerintah', aud: GOVERNANCE_AUDIENCE }, { now: T }), {
    secret: SECRET,
    audience: GOVERNANCE_AUDIENCE,
    now: T,
  })
  assert.ok(plain.ok)
  assert.equal(plain.claims.perms, undefined)
  assert.equal(hasPermission(plain.claims, 'superadmin'), false)

  const base = { sub: 'x', iat: T, exp: T + 60, jti: 'j', aud: GOVERNANCE_AUDIENCE }
  for (const [claims, reason] of [
    [{ ...base, role: 'pemerintah', perms: ['root'] }, 'hak tambahan tidak dikenal'],
    [{ ...base, role: 'pemerintah', perms: 'superadmin' }, 'hak tambahan tidak dikenal'],
    [{ ...base, role: 'admin', program: KSA, perms: ['superadmin'] }, 'hak tambahan hanya untuk pemerintah'],
  ] as const)
    assert.deepEqual(
      verifyServiceToken(forge({ alg: 'HS256', typ: 'JWT' }, claims), { secret: SECRET, audience: GOVERNANCE_AUDIENCE, now: T }),
      {
        ok: false,
        reason,
      },
    )
})
