import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ConsortiumDeployment } from '@elise/chain'
import { KIP_AUDIENCE, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Hex } from 'viem'
import { configFromEnv, createApp } from '../src/index.ts'

const SECRET = 'k'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'
const z = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
// only what the service reads at start; the routes under test never reach the chain
const dep = { chainId: 31337, anchor: z(2), fund: z(5), fees: z(6), programCodes: [KSA] } as unknown as ConsortiumDeployment
const config = {
  funderKey: '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356' as Hex,
  feederUrl: 'http://feeder.test/ws/live2.php',
  feederPassword: 'x',
  bankUrl: 'http://bank.test',
  rpcUrl: 'http://127.0.0.1:1',
  chainId: 31337,
  deployment: dep,
  dataDir: ':memory:',
}
const { app, close } = createApp({ ...config, auth: { secret: SECRET } })
after(close)

const tok = (s: TokenSubject, aud = KIP_AUDIENCE) => signServiceToken(SECRET, { ...s, aud })
const call = (method: string, path: string, token?: string) =>
  app.request(path, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })
const gov = { sub: 'puslapdik', role: 'pemerintah' } as const
const siti = { sub: 'siti', role: 'mahasiswa', program: KSA, nim: '2305110002' } as const

test('/health is public; no token or a token for another service → 401', async () => {
  assert.equal((await call('GET', '/health')).status, 200)
  assert.equal((await call('GET', '/funds')).status, 401)
  assert.equal((await call('POST', '/check')).status, 401)
  assert.equal((await call('GET', '/funds', tok(gov, 'bank-gateway'))).status, 401)
})

test('pemerintah only; a student may read just their own disbursement', async () => {
  assert.equal((await call('GET', '/funds', tok(gov))).status, 200)
  for (const who of [siti, { sub: 'admin.ksa', role: 'admin', program: KSA } as const]) {
    assert.equal((await call('GET', '/funds', tok(who))).status, 403)
    assert.equal((await call('POST', '/funds', tok(who))).status, 403)
    assert.equal((await call('POST', '/batches/1/disburse', tok(who))).status, 403)
  }
  const fund = `0x${'ab'.repeat(32)}`
  assert.equal((await call('GET', `/disbursements/${fund}/20251/2305110001`, tok(siti))).status, 403)
  // past the access check (the request then fails on the chain read, not on permission)
  assert.notEqual((await call('GET', `/disbursements/${fund}/20251/2305110002`, tok(siti))).status, 403)
})

test('batch list for pemerintah; a student lists and acknowledges only their own disbursements', async () => {
  const list = await call('GET', '/batches', tok(gov))
  assert.equal(list.status, 200)
  assert.deepEqual(await list.json(), [])
  assert.equal((await call('GET', '/batches', tok(siti))).status, 403)
  assert.equal((await call('GET', '/disbursements?nim=2305110001', tok(siti))).status, 403)
  assert.equal((await call('GET', '/disbursements', tok(gov))).status, 400) // pemerintah must name the student
  const fund = `0x${'ab'.repeat(32)}`
  const ack = `/disbursements/${fund}/20251/2305110002/acknowledge`
  // only the student relays their own acknowledgement; Puslapdik and other students are refused
  assert.equal((await call('POST', ack, tok(gov))).status, 403)
  assert.equal((await call('POST', `/disbursements/${fund}/20251/2305110001/acknowledge`, tok(siti))).status, 403)
  assert.equal((await call('GET', ack, tok(siti))).status, 403)
  const bad = await app.request(ack, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok(siti)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ receivedHash: '0x12', signature: '0x34' }),
  })
  assert.equal(bad.status, 400)
  const unknown = await app.request(ack, {
    method: 'POST',
    headers: { authorization: `Bearer ${tok(siti)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ receivedHash: `0x${'cd'.repeat(32)}`, signature: `0x${'ef'.repeat(65)}` }),
  })
  assert.equal(unknown.status, 404)
})

test('SERVICE_AUTH_SECRET is required; a short one is refused at start', () => {
  assert.throws(() => createApp({ ...config, auth: { secret: 'pendek' } }), /minimal 32/)
  const env = {
    FUNDER_KEY: config.funderKey,
    FEEDER_URL: config.feederUrl,
    FEEDER_PASSWORD: 'x',
    BANK_URL: config.bankUrl,
    RPC_URL: config.rpcUrl,
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
  }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET belum di-set/)
  assert.deepEqual(configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }).auth, { secret: SECRET })
})

test('application routes: any signed-in role reaches them, each route decides', async () => {
  assert.equal((await call('GET', '/windows')).status, 401)
  assert.equal((await call('GET', '/windows', tok(siti))).status, 200)
  assert.equal((await call('GET', '/applications', tok(siti))).status, 200)
  assert.equal((await call('GET', '/applications', tok({ sub: 'admin.ksa', role: 'admin', program: KSA }))).status, 200)
  assert.equal((await call('POST', '/windows', tok(siti))).status, 403)
  assert.equal((await call('POST', '/windows', tok({ sub: 'admin.ksa', role: 'admin', program: KSA }))).status, 403)
  assert.equal((await call('POST', '/windows/1/applications', tok(gov))).status, 403)
  assert.equal((await call('GET', '/applications/1/document', tok(gov))).status, 404)
})
