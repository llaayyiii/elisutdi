import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { NIK_ATTRIBUTE, NIK_VALIDITY_SEC, nikCommitment } from '@elise/hashing'
import { didDomain, REVOKE_ATTRIBUTE_TYPES, SET_ATTRIBUTE_TYPES } from '@elise/hashing/typed-data'
import { DEMO_RESIDENTS, createApp as dukcapilApp } from '@elise/mock-dukcapil'
import { IDENTITY_AUDIENCE, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type AttributeEvent, configFromEnv, createApp, type Registry } from '../src/index.ts'

const SECRET = 'r'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'
const REGISTRY = '0x00000000000000000000000000000000000d1d00' as Hex
const CHAIN_ID = 31337
const RELAYER_KEY = '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba' as Hex // anvil #5
const relayerAddress = privateKeyToAccount(RELAYER_KEY).address
const siti = DEMO_RESIDENTS[1]!
const sitiWallet = privateKeyToAccount('0xea6c44ac03bff858b476bba40716402b03e41b8e97e276d1baec7c37d42484a0') // anvil #16
const other = privateKeyToAccount('0x689af8efa8c651a91ad287602527f3af2fe9f6501a7ac4b061667b5a93e037fd') // anvil #17

/** EthereumDIDRegistry in memory: self-owned identities, one nonce per owner, events with their sender. */
function fakeRegistry() {
  const nonces = new Map<string, bigint>()
  const events: (AttributeEvent & { identity: Hex })[] = []
  const calls: string[] = []
  let block = 1
  const bump = (owner: Hex) => nonces.set(owner.toLowerCase(), (nonces.get(owner.toLowerCase()) ?? 0n) + 1n)
  const reg: Registry = {
    address: REGISTRY,
    chainId: CHAIN_ID,
    ownerOf: async identity => identity,
    nonceOf: async owner => nonces.get(owner.toLowerCase()) ?? 0n,
    async setAttributeSigned(a) {
      calls.push(`set:${a.identity}`)
      bump(a.identity)
      const txHash = `0x${String(++block).padStart(64, '0')}` as Hex
      events.push({
        identity: a.identity,
        name: a.name,
        value: a.value,
        validTo: 2e9,
        blockNumber: block,
        logIndex: 0,
        txHash,
        sender: relayerAddress,
      })
      return txHash
    },
    async revokeAttributeSigned(a) {
      calls.push(`revoke:${a.identity}`)
      bump(a.identity)
      const txHash = `0x${String(++block).padStart(64, '0')}` as Hex
      events.push({
        identity: a.identity,
        name: a.name,
        value: a.value,
        validTo: 0,
        blockNumber: block,
        logIndex: 0,
        txHash,
        sender: relayerAddress,
      })
      return txHash
    },
    attributes: async identity => events.filter(e => e.identity.toLowerCase() === identity.toLowerCase()),
  }
  return { reg, calls, nonces }
}

const DUKCAPIL_KEY = 'kunci-dukcapil-relayer-uji-0001'
const { app: dukcapil } = dukcapilApp({ clients: { 'identity-relayer': DUKCAPIL_KEY } })
const dukcapilFetch = ((url: string, init?: RequestInit) => dukcapil.request(url, init)) as typeof fetch

const dirs: string[] = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

function setup(opts: { maxFailedChecks?: number } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'elise-relayer-'))
  dirs.push(dataDir)
  const fake = fakeRegistry()
  const made = createApp(
    {
      relayerKey: RELAYER_KEY,
      rpcUrl: 'http://127.0.0.1:1',
      chainId: CHAIN_ID,
      deployment: '/tidak/dipakai.json',
      dukcapil: { url: 'http://dukcapil.test', apiKey: DUKCAPIL_KEY },
      dataDir,
      auth: { secret: SECRET },
      ...opts,
    },
    { registry: fake.reg, fetch: dukcapilFetch },
  )
  after(made.close)
  return { ...made, ...fake, dataDir }
}

const sitiToken: TokenSubject = { sub: '2305110002', role: 'mahasiswa', program: KSA, nim: '2305110002' }
const tok = (s: TokenSubject, aud = IDENTITY_AUDIENCE) => signServiceToken(SECRET, { ...s, aud })
async function call(
  app: ReturnType<typeof setup>['app'],
  method: string,
  path: string,
  body?: unknown,
  token: string | null = tok(sitiToken),
) {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

const salt = `0x${'5a'.repeat(32)}` as Hex
async function signedBind(
  signer = sitiWallet,
  person: { nik: string; name: string; birthDate: string } = siti,
  opts: { nonce?: bigint; identity?: Hex } = {},
) {
  const identity = opts.identity ?? signer.address
  const signature = await signer.signTypedData({
    domain: didDomain(CHAIN_ID, REGISTRY),
    types: SET_ATTRIBUTE_TYPES,
    primaryType: 'SetAttribute',
    message: {
      identity,
      name: NIK_ATTRIBUTE,
      value: nikCommitment(person.nik, salt),
      validity: BigInt(NIK_VALIDITY_SEC),
      nonce: opts.nonce ?? 0n,
    },
  })
  return { identity, nik: person.nik, name: person.name, birthDate: person.birthDate, salt, signature }
}

/** Captures console output while `fn` runs. */
async function quietly<T>(fn: () => Promise<T>): Promise<{ result: T; output: string }> {
  const lines: string[] = []
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info }
  for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void lines.push(a.map(String).join(' '))
  try {
    return { result: await fn(), output: lines.join('\n') }
  } finally {
    Object.assign(console, orig)
  }
}

test('student binds a NIK Dukcapil confirms: relayed once, only the commitment kept', async () => {
  const s = setup()
  const bind = await signedBind()
  const { result: r, output } = await quietly(() => call(s.app, 'POST', '/bindings', bind))
  assert.equal(r.status, 201, JSON.stringify(r.body))
  assert.equal(r.body.state, 'active')
  assert.equal(r.body.commitment, nikCommitment(siti.nik, salt))
  assert.equal(r.body.did, `did:ethr:${sitiWallet.address}`)
  assert.deepEqual(s.calls, [`set:${sitiWallet.address}`])
  assert.ok(!JSON.stringify(r.body).includes(siti.nik), 'the answer has no NIK')
  assert.ok(!output.includes(siti.nik), 'nothing logged the NIK')

  // the DID document: one active nikHash attribute, relayed (= checked by Dukcapil), the next nonce is 1
  const d = await call(s.app, 'GET', `/did/${sitiWallet.address}`)
  assert.equal(d.status, 200)
  assert.equal(d.body.nonce, '1')
  assert.equal(d.body.nik.label, 'elise/nikHash')
  assert.equal(d.body.nik.active, true)
  assert.equal(d.body.nik.relayed, true)
  assert.equal(d.body.document.id, `did:ethr:${sitiWallet.address}`)

  // a second binding for the same student is refused until the first is revoked
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind(sitiWallet, siti, { nonce: 1n }))).status, 409)
  assert.deepEqual(
    (await call(s.app, 'GET', '/bindings/me')).body.map((b: any) => b.state),
    ['active'],
  )
})

test('a NIK that Dukcapil does not match is refused and never relayed; retries are limited', async () => {
  const s = setup({ maxFailedChecks: 2 })
  for (const wrong of [
    { ...siti, name: 'Siti Rahma' },
    { ...siti, birthDate: '2005-03-15' },
  ]) {
    const r = await call(s.app, 'POST', '/bindings', await signedBind(sitiWallet, wrong))
    assert.equal(r.status, 422, JSON.stringify(r.body))
    assert.match(r.body.error, /tidak cocok/)
    assert.ok(!r.body.error.includes(siti.nik))
  }
  assert.deepEqual(s.calls, [])
  // the limit: even the right data waits now (the relayer is no NIK oracle)
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind())).status, 429)
  assert.deepEqual(s.calls, [])
})

test('a signature that is not the identity owner’s, or over other data, is refused before Dukcapil', async () => {
  const s = setup({ maxFailedChecks: 1 })
  // signed by another wallet for Siti's identity
  let r = await call(s.app, 'POST', '/bindings', await signedBind(other, siti, { identity: sitiWallet.address }))
  assert.equal(r.status, 400)
  assert.match(r.body.error, /Tanda tangan tidak sah/)
  // signed by Siti, but the NIK sent differs from the one in the signed commitment
  const signed = await signedBind()
  r = await call(s.app, 'POST', '/bindings', { ...signed, nik: DEMO_RESIDENTS[0]!.nik })
  assert.equal(r.status, 400)
  // stale nonce
  r = await call(s.app, 'POST', '/bindings', await signedBind(sitiWallet, siti, { nonce: 7n }))
  assert.equal(r.status, 400)
  assert.deepEqual(s.calls, [])
  // none of those counted as a Dukcapil failure (limit 1): the right request still goes through
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind())).status, 201)
})

test('revoke: only the owner’s RevokeAttribute signature over the stored commitment', async () => {
  const s = setup()
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind())).status, 201)
  const revokeSig = (signer: typeof sitiWallet, nonce: bigint) =>
    signer.signTypedData({
      domain: didDomain(CHAIN_ID, REGISTRY),
      types: REVOKE_ATTRIBUTE_TYPES,
      primaryType: 'RevokeAttribute',
      message: { identity: sitiWallet.address, name: NIK_ATTRIBUTE, value: nikCommitment(siti.nik, salt), nonce },
    })
  let r = await call(s.app, 'POST', '/bindings/revoke', { identity: sitiWallet.address, signature: await revokeSig(other, 1n) })
  assert.equal(r.status, 400)
  r = await call(s.app, 'POST', '/bindings/revoke', { identity: sitiWallet.address, signature: await revokeSig(sitiWallet, 1n) })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.state, 'revoked')
  const d = await call(s.app, 'GET', `/did/${sitiWallet.address}`)
  assert.equal(d.body.nik.active, false)
  assert.equal(d.body.nik.validTo, 0)
  assert.equal(
    (await call(s.app, 'POST', '/bindings/revoke', { identity: sitiWallet.address, signature: await revokeSig(sitiWallet, 2n) })).status,
    404,
  )
  // after revoking, binding again works (new nonce)
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind(sitiWallet, siti, { nonce: 2n }))).status, 201)
})

test('no clear NIK (or salt, name, birth date) at rest', async () => {
  const s = setup({ maxFailedChecks: 10 })
  await call(s.app, 'POST', '/bindings', await signedBind(sitiWallet, { ...siti, name: 'Bukan Siti' }))
  await call(s.app, 'POST', '/bindings', await signedBind())
  s.close()
  for (const f of readdirSync(s.dataDir)) {
    const bytes = readFileSync(join(s.dataDir, f))
    for (const secret of [siti.nik, salt.slice(2), 'Rahmawati', siti.birthDate])
      assert.equal(bytes.includes(Buffer.from(secret)), false, `${f} contains ${secret}`)
    assert.equal(bytes.includes(Buffer.from(nikCommitment(siti.nik, salt).slice(2))), true, 'the commitment is kept')
  }
})

test('service tokens: none or another audience → 401; students only for themselves; stats for pemerintah', async () => {
  const s = setup()
  assert.equal((await s.app.request('/health')).status, 200)
  assert.equal((await call(s.app, 'GET', '/bindings/me', undefined, null)).status, 401)
  assert.equal((await call(s.app, 'GET', '/bindings/me', undefined, tok(sitiToken, 'kip-service'))).status, 401)
  const gov = tok({ sub: 'pddikti', role: 'pemerintah' })
  const admin = tok({ sub: 'admin.ksa', role: 'admin', program: KSA })
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind(), gov)).status, 403)
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind(), admin)).status, 403)
  assert.equal((await call(s.app, 'GET', '/stats', undefined, tok(sitiToken))).status, 403)
  assert.equal((await call(s.app, 'POST', '/bindings', await signedBind())).status, 201)
  const stats = await call(s.app, 'GET', '/stats', undefined, gov)
  assert.deepEqual(stats.body, [{ program: KSA, active: 1, revoked: 0 }])
  assert.equal((await call(s.app, 'GET', '/did/bukan-alamat', undefined, gov)).status, 400)
})

test('SERVICE_AUTH_SECRET and Dukcapil client key are required at start', () => {
  const env = {
    RELAYER_KEY,
    RPC_URL: 'http://127.0.0.1:1',
    CHAIN_ID: '31337',
    DEPLOYMENT: '/tidak/ada.json',
    DUKCAPIL_URL: 'http://dukcapil.test/',
    DUKCAPIL_API_KEY: DUKCAPIL_KEY,
  }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET belum di-set/)
  assert.throws(() => configFromEnv({ ...env, DUKCAPIL_API_KEY: '', SERVICE_AUTH_SECRET: SECRET }), /DUKCAPIL_API_KEY/)
  const c = configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET })
  assert.equal(c.dukcapil.url, 'http://dukcapil.test')
  assert.throws(() => createApp({ ...c, auth: { secret: 'pendek' } }), /minimal 32/)
})
