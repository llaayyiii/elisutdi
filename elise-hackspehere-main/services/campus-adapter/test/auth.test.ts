import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ConsortiumDeployment } from '@elise/chain'
import { campusAudience, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Hex } from 'viem'
import { configFromEnv, createApp } from '../src/index.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const SECRET = 's'.repeat(40)
const SIAKAD = 'http://siakad.test'
const z = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
// only what the services read at start; the routes under test never reach the chain
const dep = {
  chainId: 31337,
  anchor: z(2),
  sbt: z(3),
  cards: z(4),
  programCodes: [KSA, KSB],
  programIssuers: [z(9), z(10)],
} as ConsortiumDeployment
const config = {
  campusKey: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as Hex,
  programCode: KSA,
  siakadUrl: SIAKAD,
  feederUrl: 'http://feeder.test/ws/live2.php',
  feederPassword: 'x',
  rpcUrl: 'http://127.0.0.1:1',
  chainId: 31337,
  deployment: dep,
  dataDir: ':memory:',
}
const { app, close } = createApp({ ...config, auth: { secret: SECRET } })
after(close)

// SIAKAD stub: allowed reads reach it, refused ones never do
const realFetch = globalThis.fetch
const siakadCalls: string[] = []
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith(SIAKAD)) return realFetch(input, init)
  siakadCalls.push(url)
  if (url.includes('/students/')) return Response.json({ nim: '2305110002', name: 'Siti', program: KSA, grades: [], graduation: null })
  if (url.includes('/grades?'))
    return Response.json({
      grades: [
        {
          nim: '2305110002',
          name: 'Siti',
          courseCode: 'IF2201',
          courseName: 'Struktur Data',
          credits: 3,
          letter: 'B',
          score: '70.00',
          version: 1,
        },
      ],
    })
  if (url.includes('/graduations?')) return Response.json({ graduations: [] })
  return Response.json({ error: 'mahasiswa ini sudah diyudisium' }, { status: 409 })
}) as typeof fetch
after(() => {
  globalThis.fetch = realFetch
})

const tok = (s: TokenSubject, opts: { aud?: string; now?: number; secret?: string } = {}) =>
  signServiceToken(opts.secret ?? SECRET, { ...s, aud: opts.aud ?? campusAudience(KSA) }, { now: opts.now })
const call = (method: string, path: string, token?: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const adminKSA = { sub: 'admin.ksa', role: 'admin', program: KSA } as const
const adminKSB = { sub: 'admin.ksb', role: 'admin', program: KSB } as const
const dosenKSA = { sub: 'dosen.ksa', role: 'dosen', program: KSA } as const
const siti = { sub: 'siti', role: 'mahasiswa', program: KSA, nim: '2305110002' } as const
const gov = { sub: 'pddikti', role: 'pemerintah' } as const

test('/health is public', async () => {
  assert.equal((await call('GET', '/health')).status, 200)
})

test('no token, expired token, wrong secret or wrong audience → 401', async () => {
  assert.equal((await call('GET', '/reports?semester=20251')).status, 401)
  assert.equal((await call('GET', '/reports?semester=20251', 'not-a-token')).status, 401)
  assert.equal((await call('GET', '/reports?semester=20251', tok(adminKSA, { now: Math.floor(Date.now() / 1000) - 600 }))).status, 401)
  assert.equal((await call('GET', '/reports?semester=20251', tok(adminKSA, { secret: 'o'.repeat(40) }))).status, 401)
  // a token meant for the KSB instance is not accepted here, even by its own admin
  assert.equal((await call('POST', '/reports', tok(adminKSB, { aud: campusAudience(KSB) }), { semester: 20251 })).status, 401)
})

test('write endpoints: admin of this program only', async () => {
  for (const [method, path] of [
    ['POST', '/reports'],
    ['POST', '/reveal'],
    ['POST', '/graduations'],
    ['POST', '/diplomas'],
    ['POST', '/diplomas/1/revoke'],
    ['POST', '/fees'],
    ['POST', '/cards'],
    ['POST', '/cards/1/renew'],
    ['POST', '/cards/1/revoke'],
  ] as const) {
    for (const who of [adminKSB, dosenKSA, siti, gov]) {
      const res = await call(method, path, tok(who), { semester: 20251, nim: '2305110002', reason: 'x' })
      assert.equal(res.status, 403, `${who.sub} ${method} ${path}`)
    }
  }
  // the admin gets past auth (the request then fails on validation, not on permission)
  assert.equal((await call('POST', '/reports', tok(adminKSA), {})).status, 400)
  const grad = await call('POST', '/graduations', tok(adminKSA), { nim: '2305110001', semester: 20251 })
  assert.equal(grad.status, 409) // SIAKAD's answer passed through
  // a tariff is validated before anything reaches the chain
  assert.equal((await call('POST', '/fees', tok(adminKSA), { academicYear: 2025, feeType: 'SPP', amount: 1 })).status, 400)
  assert.equal((await call('POST', '/fees', tok(adminKSA), { academicYear: 2025, feeType: 'UKT', golongan: 3, amount: 0 })).status, 400)
})

test('tariffs: readable by the program (staff, students) and government, not by another program', async () => {
  assert.equal((await call('GET', '/fees', tok(adminKSB))).status, 403)
  assert.equal((await call('GET', '/fees', tok({ ...siti, program: KSB }))).status, 403)
})

test('reads: reports/status for staff and government; SIAKAD grades for staff only', async () => {
  assert.equal((await call('GET', '/reports?semester=20251', tok(dosenKSA))).status, 200)
  assert.equal((await call('GET', '/reports?semester=20251', tok(gov))).status, 200)
  assert.equal((await call('GET', '/reports?semester=20251', tok(siti))).status, 403)
  assert.equal((await call('GET', '/status/20251', tok(siti))).status, 403)
  assert.equal((await call('GET', '/status/20251', tok(adminKSB))).status, 403)
  const grades = await call('GET', '/siakad/grades?semester=20251', tok(dosenKSA))
  assert.equal(grades.status, 200)
  const body = (await grades.json()) as { program: string; grades: { courseName: string }[]; graduations: unknown[] }
  assert.equal(body.program, KSA)
  assert.equal(body.grades[0]?.courseName, 'Struktur Data')
  assert.equal((await call('GET', '/siakad/grades?semester=20251', tok(siti))).status, 403)
  assert.equal((await call('GET', '/siakad/grades?semester=20251', tok(gov))).status, 403)
})

test('students: only their own record, proof and diplomas', async () => {
  const before = siakadCalls.length
  assert.equal((await call('GET', '/students/2305110003', tok(siti))).status, 403)
  assert.equal((await call('GET', '/proof?semester=20251&nim=2305110003&course=IF2201', tok(siti))).status, 403)
  assert.equal(siakadCalls.length, before) // refused before SIAKAD is asked
  assert.equal((await call('GET', '/students/2305110002', tok(siti))).status, 200)
  assert.equal((await call('GET', '/students/2305110002', tok(dosenKSA))).status, 200)
  assert.equal((await call('GET', '/students/2305110002', tok({ ...siti, program: KSB }))).status, 403)
  assert.equal((await call('GET', '/students/2305110002', tok(gov))).status, 403)
  const list = await call('GET', '/diplomas', tok(siti))
  assert.equal(list.status, 200)
  assert.deepEqual(await list.json(), [])
  assert.equal((await call('GET', '/diplomas', tok(gov))).status, 403)
  assert.equal((await call('GET', '/diplomas', tok(adminKSB))).status, 403)
})

test('student cards: staff see the list, a student only their own; the SIAKAD student list is staff only', async () => {
  const own = await call('GET', '/cards', tok(siti))
  assert.equal(own.status, 200)
  assert.deepEqual(await own.json(), [])
  assert.equal((await call('GET', '/cards', tok(dosenKSA))).status, 200)
  assert.equal((await call('GET', '/cards', tok(gov))).status, 403)
  assert.equal((await call('GET', '/cards', tok(adminKSB))).status, 403)
  assert.equal((await call('GET', '/cards', tok({ ...siti, program: KSB }))).status, 403)
  assert.equal((await call('GET', '/cards/1', tok(siti))).status, 404) // no such card in this campus
  const before = siakadCalls.length
  assert.equal((await call('GET', '/siakad/students', tok(siti))).status, 403)
  assert.equal((await call('GET', '/siakad/students', tok(gov))).status, 403)
  assert.equal(siakadCalls.length, before)
  // the admin is validated before anything reaches SIAKAD or the chain
  assert.equal((await call('POST', '/cards', tok(adminKSA), { nim: '2305110002', holder: 'bukan-alamat' })).status, 400)
  assert.equal((await call('POST', '/cards', tok(adminKSA), { holder: '0xdD2FD4581271e230360230F9337D5c0430Bf44C0' })).status, 400)
  assert.equal((await call('POST', '/cards/1/revoke', tok(adminKSA), {})).status, 400)
})

test('a missing or short secret is refused at start; there is no open mode', () => {
  assert.throws(() => createApp({ ...config, auth: { secret: 'short' } }), /minimal/)
  assert.throws(() => createApp({ ...config, auth: undefined as never }), /minimal/)
  assert.throws(() => createApp({ ...config, auth: 'off' as never }), /minimal/)
})

test('configFromEnv: SERVICE_AUTH_SECRET is required', () => {
  const env = {
    CAMPUS_KEY: config.campusKey,
    PROGRAM_CODE: KSA,
    SIAKAD_URL: SIAKAD,
    FEEDER_URL: config.feederUrl,
    FEEDER_PASSWORD: 'x',
    RPC_URL: config.rpcUrl,
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
    BANK_CALLBACK_SECRET: 'rahasia-notifikasi',
    FILES_KEY: 'k'.repeat(32),
  }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET belum di-set/)
  assert.throws(() => configFromEnv({ ...env, SERVICE_AUTH_SECRET: 'pendek' }), /minimal 32/)
  assert.deepEqual(configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }).auth, { secret: SECRET })
})
