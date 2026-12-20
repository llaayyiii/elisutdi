import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CARD_FIELDS, encodeCardPackage, encodeGradePackage } from '@elise/credentials'
import { signServiceToken, type TokenSubject, VERIFY_API_AUDIENCE } from '@elise/service-auth'
import { BATCH_MAX, configFromEnv, createApp, detect, KeyLimiter, type VerifyResult } from '../src/index.ts'

const SECRET = 'rahasia-layanan-verify-api-untuk-uji-0001'
const token = (s: TokenSubject) => `Bearer ${signServiceToken(SECRET, { ...s, aud: VERIFY_API_AUDIENCE })}`
const SUPERADMIN = token({ sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'] })
const LLDIKTI = token({ sub: 'lldikti', role: 'pemerintah' })
const ADMIN = token({ sub: 'admin.ksa', role: 'admin', program: 'KSA/S1-INFORMATIKA' })
const H = `0x${'ab'.repeat(32)}` as const

const GRADE = encodeGradePackage({
  t: 'nilai',
  v: 1,
  programId: H,
  semesterId: 20251,
  record: { nimHash: H, courseCode: 'IF2201', credits: 3, letterGrade: 'B+', scoreX100: 7600, version: 1 },
  proof: [H],
})
const CARD = encodeCardPackage({
  t: 'ktm',
  v: 1,
  cardId: 3,
  issuerName: 'Kampus Simulasi B',
  status: 'aktif',
  signature: `0x${'11'.repeat(65)}`,
  entries: CARD_FIELDS.map(field => ({ field, digest: H })),
})

/** Decides by what was detected, like the real one, without a chain. */
const fakeVerify = async (d: ReturnType<typeof detect>): Promise<VerifyResult> =>
  d.kind === 'ktm'
    ? {
        kind: 'ktm',
        valid: false,
        provisional: false,
        assurance: 'anchored',
        proof: { anchored: null, sealed: null },
        outcome: 'dicabut',
        status: { code: 'DICABUT', label: 'Dicabut', en: 'Revoked' },
        issuer: null,
        checks: [{ id: 'state', status: 'fail', detail: 'Dicabut' }],
        cardId: d.pkg.cardId,
        authentic: true,
        validUntil: null,
        revokedAt: null,
        revealed: [],
        holderAddress: null,
      }
    : {
        kind: 'nilai',
        valid: true,
        provisional: false,
        assurance: 'consortium',
        proof: { anchored: null, sealed: null },
        outcome: 'valid',
        status: { code: 'SESUAI', label: 'Sesuai', en: 'Matches the verified report' },
        issuer: null,
        checks: [],
        semesterId: 20251,
        reportStatus: { code: 'SELARAS', label: 'Terverifikasi', en: 'Verified' },
        record: null,
      }

function setup(perMinute = 120) {
  const h = createApp(
    {
      auth: { secret: SECRET },
      dataDir: ':memory:',
      perMinute,
      consortiumRpc: 'http://unused',
      consortiumChainId: 1,
      publicRpc: 'http://unused',
      publicChainId: 2,
      deployment: 'unused',
      publicDeployment: 'unused',
    },
    { verify: fakeVerify as never },
  )
  const req = (method: string, path: string, body?: unknown, auth?: string, extra: Record<string, string> = {}) =>
    h.app.request(path, {
      method,
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return { ...h, req }
}

test('detect: links and bare fragments of each kind; anything else is unreadable', () => {
  assert.equal(detect(`http://127.0.0.1:4700/nilai/#${GRADE}`).kind, 'nilai')
  assert.equal(detect(CARD).kind, 'ktm')
  assert.throws(() => detect('https://example.com/#bukan-bukti'), /Bukan bukti/)
  assert.throws(() => detect(42), /teks/)
})

test('keys: issued once by the superadmin, stored hashed, listed with usage, revoked → 401', async () => {
  const s = setup()
  try {
    assert.equal((await s.req('POST', '/admin/keys', { label: 'HR PT Contoh' })).status, 401)
    assert.equal((await s.req('POST', '/admin/keys', { label: 'HR PT Contoh' }, LLDIKTI)).status, 403)
    assert.equal((await s.req('GET', '/admin/keys', undefined, ADMIN)).status, 403)
    assert.equal((await s.req('POST', '/admin/keys', { label: 'x' }, SUPERADMIN)).status, 400)
    const made = await s.req('POST', '/admin/keys', { label: 'HR PT Contoh' }, SUPERADMIN)
    assert.equal(made.status, 201)
    const k = (await made.json()) as { id: string; key: string }
    assert.match(k.key, /^elise_vk_[0-9a-f]{10}_[A-Za-z0-9_-]{32}$/)

    // the database holds only the hash
    const row = s.keys.get(k.id)
    assert.ok(row && !row.hash.includes(k.key.slice(-32)))
    const listed = (await (await s.req('GET', '/admin/keys', undefined, LLDIKTI)).json()) as Record<string, unknown>[]
    assert.equal(listed.length, 1)
    assert.equal(JSON.stringify(listed).includes(k.key), false, 'the key is never shown again')

    const ok = await s.req('POST', '/v1/verify', { package: GRADE }, `Bearer ${k.key}`)
    assert.equal(ok.status, 200)
    assert.equal(((await ok.json()) as { result: { outcome: string } }).result.outcome, 'valid')
    const viaHeader = await s.req('POST', '/v1/verify', { package: CARD }, undefined, { 'x-api-key': k.key })
    assert.equal(((await viaHeader.json()) as { result: { status: { code: string; en: string } } }).result.status.en, 'Revoked')

    assert.equal((await s.req('POST', `/admin/keys/${k.id}/revoke`, {}, SUPERADMIN)).status, 200)
    const after = await s.req('POST', '/v1/verify', { package: GRADE }, `Bearer ${k.key}`)
    assert.equal(after.status, 401)
    assert.match(after.headers.get('www-authenticate') ?? '', /Bearer/)
    const usage = ((await (await s.req('GET', '/admin/keys', undefined, LLDIKTI)).json()) as { usage: { requests: number } }[])[0]
    assert.equal(usage?.usage.requests, 2)
  } finally {
    s.close()
  }
})

test('bad keys → 401; unreadable package → 422; batch limits; over the per-minute budget → 429 with Retry-After', async () => {
  const s = setup(5)
  try {
    const { key } = (await (await s.req('POST', '/admin/keys', { label: 'Portal CPNS (uji)' }, SUPERADMIN)).json()) as { key: string }
    for (const bad of [undefined, 'Bearer ', 'Bearer elise_vk_0000000000_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', `Bearer ${key}x`])
      assert.equal((await s.req('POST', '/v1/verify', { package: GRADE }, bad)).status, 401, String(bad))

    assert.equal((await s.req('POST', '/v1/verify', { package: 'bukan bukti' }, `Bearer ${key}`)).status, 422)
    assert.equal((await s.req('POST', '/v1/verify/batch', { packages: [] }, `Bearer ${key}`)).status, 400)
    const tooMany = Array.from({ length: BATCH_MAX + 1 }, () => GRADE)
    assert.equal((await s.req('POST', '/v1/verify/batch', { packages: tooMany }, `Bearer ${key}`)).status, 400)

    const batch = await s.req('POST', '/v1/verify/batch', { packages: [GRADE, 'rusak', CARD] }, `Bearer ${key}`)
    assert.equal(batch.status, 200)
    const out = (await batch.json()) as { results: { index: number; result?: { kind: string }; error?: string }[] }
    assert.deepEqual(
      out.results.map(r => r.result?.kind ?? 'error'),
      ['nilai', 'error', 'ktm'],
    )
    // 1 + 3 = 4 of 5 used: a batch of 2 is over the budget
    const limited = await s.req('POST', '/v1/verify/batch', { packages: [GRADE, GRADE] }, `Bearer ${key}`)
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers.get('retry-after')) > 0)

    // the log: endpoint, counts, status and outcomes; never a package
    const log = (await (await s.req('GET', '/admin/requests', undefined, LLDIKTI)).json()) as Record<string, unknown>[]
    assert.deepEqual(
      log.map(r => r.status),
      [429, 200, 422],
    )
    assert.deepEqual(log[1]?.outcomes, ['nilai:valid', 'tidak-terbaca', 'ktm:dicabut'])
    const all = JSON.stringify(log)
    assert.equal(all.includes(GRADE.slice(0, 40)), false)
    assert.equal(all.includes(CARD.slice(0, 40)), false)
  } finally {
    s.close()
  }
})

test('the limiter weighs batches and frees up after a minute', () => {
  const l = new KeyLimiter(10)
  assert.equal(l.take('k', 6, 0), 0)
  assert.ok(l.take('k', 5, 1_000) > 0)
  assert.equal(l.take('k', 4, 2_000), 0)
  assert.equal(l.take('k', 6, 61_000), 0)
})

test('config: secret, both chains and both deployments are required', () => {
  assert.throws(() => configFromEnv({}), /SERVICE_AUTH_SECRET/)
  assert.throws(() => configFromEnv({ SERVICE_AUTH_SECRET: SECRET }), /RPC_URL/)
  const c = configFromEnv({
    SERVICE_AUTH_SECRET: SECRET,
    RPC_URL: 'http://127.0.0.1:1',
    CHAIN_ID: '1',
    DEPLOYMENT: 'a.json',
    PUBLIC_RPC_URL: 'http://127.0.0.1:2',
    PUBLIC_CHAIN_ID: '2',
    PUBLIC_DEPLOYMENT: 'b.json',
    PROGRAM_NAMES: '{"KSA/S1-INFORMATIKA":{"campus":"Kampus Simulasi A","prodi":"S1 Informatika"}}',
  })
  assert.deepEqual(c.programs, [{ code: 'KSA/S1-INFORMATIKA', campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' }])
})
