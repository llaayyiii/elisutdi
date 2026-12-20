import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ConsortiumDeployment } from '@elise/chain'
import { BANK_GATEWAY_AUDIENCE, campusAudience, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Hex } from 'viem'
import { configFromEnv, createApp } from '../src/index.ts'

const SECRET = 'g'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'
const z = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
// only what the gateway reads at start; the routes under test never reach the chain or the bank
const dep = { chainId: 31337, payments: z(4), fund: z(5), fees: z(6), programCodes: [KSA] } as unknown as ConsortiumDeployment
const config = {
  bankKey: '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e' as Hex,
  bankUrl: 'http://bank.test',
  rpcUrl: 'http://127.0.0.1:1',
  chainId: 31337,
  deployment: dep,
  dataDir: ':memory:',
}
const { app, close } = createApp({ ...config, auth: { secret: SECRET } })
after(close)

const tok = (s: TokenSubject, aud = BANK_GATEWAY_AUDIENCE) => signServiceToken(SECRET, { ...s, aud })
const call = (method: string, path: string, token?: string) =>
  app.request(path, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })
const gov = { sub: 'lldikti', role: 'pemerintah' } as const
const admin = { sub: 'admin.ksa', role: 'admin', program: KSA } as const
const siti = { sub: 'siti', role: 'mahasiswa', program: KSA, nim: '2305110002' } as const

test('/health is public; every other route needs a bank-gateway token', async () => {
  assert.equal((await call('GET', '/health')).status, 200)
  for (const [m, p] of [
    ['GET', '/settlements'],
    ['GET', '/flags'],
    ['POST', '/sync'],
    ['POST', '/refunds'],
    ['GET', '/refunds'],
    ['GET', `/refunds/0x${'ab'.repeat(32)}`],
    ['POST', `/refunds/0x${'ab'.repeat(32)}/confirm`],
    ['GET', '/audit'],
    ['GET', `/receipts/0x${'ab'.repeat(32)}`],
  ] as const) {
    assert.equal((await call(m, p)).status, 401, `${m} ${p}`)
    assert.equal((await call(m, p, tok(gov, campusAudience(KSA)))).status, 401, `${m} ${p} wrong audience`)
  }
})

test('scopes: pemerintah sees all, campus staff their program, students their own rows', async () => {
  assert.equal((await call('GET', '/settlements', tok(gov))).status, 200)
  assert.equal((await call('GET', '/settlements', tok(admin))).status, 200)
  assert.equal((await call('GET', '/settlements?program=KSB%2FS1-SISTEM-INFORMASI', tok(admin))).status, 403)
  assert.equal((await call('GET', '/settlements', tok(siti))).status, 200)
  assert.equal((await call('GET', '/settlements?nim=2305110001', tok(siti))).status, 403)
  assert.equal((await call('GET', '/flags', tok(siti))).status, 403)
  assert.equal((await call('POST', '/sync', tok(siti))).status, 403)
  assert.equal((await call('POST', '/sync', tok({ sub: 'dosen.ksa', role: 'dosen', program: KSA }))).status, 403)
})

test('audit is for pemerintah; refund lists follow the settlement scopes; relaying a confirmation needs the payer', async () => {
  assert.equal((await call('GET', '/audit', tok(admin))).status, 403)
  assert.equal((await call('GET', '/audit', tok(siti))).status, 403)
  assert.equal((await call('GET', '/refunds', tok(gov))).status, 200)
  assert.equal((await call('GET', '/refunds', tok(admin))).status, 200)
  assert.equal((await call('GET', '/refunds?program=KSB%2FS1-SISTEM-INFORMASI', tok(admin))).status, 403)
  assert.equal((await call('GET', '/refunds', tok(siti))).status, 200)
  assert.equal((await call('GET', '/refunds?nim=2305110001', tok(siti))).status, 403)
  // an unknown receipt is 404 for anyone allowed to ask; no chain call is made
  assert.equal((await call('POST', `/refunds/0x${'ab'.repeat(32)}/confirm`, tok(siti))).status, 404)
  assert.equal((await call('GET', `/receipts/0x${'ab'.repeat(32)}`, tok(siti))).status, 404)
})

test('SERVICE_AUTH_SECRET is required; a short one is refused at start', () => {
  assert.throws(() => createApp({ ...config, auth: { secret: 'pendek' } }), /minimal 32/)
  const env = {
    BANK_KEY: config.bankKey,
    BANK_URL: config.bankUrl,
    RPC_URL: config.rpcUrl,
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
  }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET belum di-set/)
  assert.deepEqual(configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }).auth, { secret: SECRET })
})
