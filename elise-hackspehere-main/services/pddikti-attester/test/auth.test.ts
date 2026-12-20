import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { ConsortiumDeployment } from '@elise/chain'
import { ATTESTER_AUDIENCE, campusAudience, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Hex } from 'viem'
import { configFromEnv, createApp } from '../src/index.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const SECRET = 'p'.repeat(40)
const z = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Hex
// only what the services read at start; the routes under test never reach the chain
const dep = {
  chainId: 31337,
  anchor: z(2),
  sbt: z(3),
  programCodes: [KSA],
  programIssuers: [z(9)],
} as ConsortiumDeployment
const config = {
  authorityKey: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a' as Hex,
  feederUrl: 'http://feeder.test/ws/live2.php',
  feederPassword: 'x',
  rpcUrl: 'http://127.0.0.1:1',
  chainId: 31337,
  deployment: dep,
  dataDir: ':memory:',
}
const { app, close } = createApp({ ...config, auth: { secret: SECRET } })
after(close)

const tok = (s: TokenSubject, aud = ATTESTER_AUDIENCE) => signServiceToken(SECRET, { ...s, aud })
const call = (method: string, path: string, token?: string) =>
  app.request(path, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })
const gov = { sub: 'pddikti', role: 'pemerintah' } as const

test('/health is public', async () => {
  assert.equal((await call('GET', '/health')).status, 200)
})

test('missing or wrong-audience token → 401', async () => {
  for (const [m, p] of [
    ['POST', '/process'],
    ['GET', '/queue'],
    ['GET', '/attestations'],
  ] as const)
    assert.equal((await call(m, p)).status, 401)
  assert.equal((await call('POST', '/process', tok(gov, campusAudience(KSA)))).status, 401)
})

test('only pemerintah may use the queue', async () => {
  for (const who of [
    { sub: 'admin.ksa', role: 'admin', program: KSA },
    { sub: 'dosen.ksa', role: 'dosen', program: KSA },
    { sub: 'siti', role: 'mahasiswa', program: KSA, nim: '2305110002' },
  ] as const) {
    for (const [m, p] of [
      ['POST', '/process'],
      ['GET', '/queue'],
      ['GET', '/attestations'],
    ] as const)
      assert.equal((await call(m, p, tok(who))).status, 403, `${who.role} ${p}`)
  }
  const res = await call('GET', '/attestations', tok(gov))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), [])
})

test('a missing or short secret is refused at start; there is no open mode', () => {
  assert.throws(() => createApp({ ...config, auth: { secret: 'short' } }), /minimal/)
  assert.throws(() => createApp({ ...config, auth: 'off' as never }), /minimal/)
  const env = {
    AUTHORITY_KEY: config.authorityKey,
    FEEDER_URL: config.feederUrl,
    FEEDER_PASSWORD: 'x',
    RPC_URL: config.rpcUrl,
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
  }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET belum di-set/)
  assert.deepEqual(configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }).auth, { secret: SECRET })
})
