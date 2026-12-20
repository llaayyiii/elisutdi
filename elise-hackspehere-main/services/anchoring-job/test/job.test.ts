import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { anchorRegistryAbi } from '@elise/chain'
import { ANCHORING_AUDIENCE, signServiceToken } from '@elise/service-auth'
import { decodeFunctionData, encodeFunctionResult, type Hex } from 'viem'
import { configFromEnv, createAnchoringJob, createApp, isLocalRpc, parseRequestSecrets, timingFor } from '../src/index.ts'

const KEY = '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a' as Hex
const dep = {
  chainId: 84532,
  council: '0x0000000000000000000000000000000000000c01',
  anchorRegistry: '0x00000000000000000000000000000000000000a1',
} as const
const config = {
  anchorKey: KEY,
  consortiumRpcUrl: 'http://consortium.test',
  publicRpcUrl: 'http://public.test',
  publicChainId: 84532,
  deployment: dep,
}
const SECRET = 'a'.repeat(40)
const gov = (aud = ANCHORING_AUDIENCE) => ({
  authorization: `Bearer ${signServiceToken(SECRET, { sub: 'pddikti', role: 'pemerintah', aud })}`,
})

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

/**
 * Consortium at `head`; AnchorRegistry already anchored `anchored`. Records every RPC method per host. Consortium
 * blocks listed in `busy` carry a transaction; all others are empty.
 */
function scriptRpc(head: bigint, anchored: bigint, busy: bigint[] = []) {
  const calls: string[] = []
  const hash = `0x${'ab'.repeat(32)}` as Hex
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const reqs = JSON.parse(init.body)
    const one = (r: { id: number; method: string; params: unknown[] }) => {
      calls.push(`${new URL(url).host}:${r.method}`)
      let result: unknown
      if (r.method === 'eth_blockNumber') result = `0x${head.toString(16)}`
      else if (r.method === 'eth_getBlockByNumber') {
        const n = r.params[0] === 'latest' ? head : BigInt(r.params[0] as string)
        result = {
          number: `0x${n.toString(16)}`,
          hash,
          parentHash: hash,
          timestamp: '0x1',
          transactions: busy.includes(n) ? [`0x${'cd'.repeat(32)}`] : [],
          logsBloom: `0x${'0'.repeat(512)}`,
        }
      } else if (r.method === 'eth_call') {
        const { functionName } = decodeFunctionData({ abi: anchorRegistryAbi, data: (r.params[0] as { data: Hex }).data })
        if (functionName === 'latestBlock') result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName, result: anchored })
        else if (functionName === 'latest')
          result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName, result: [anchored, hash] })
        else if (functionName === 'anchoredAt')
          result = encodeFunctionResult({ abi: anchorRegistryAbi, functionName, result: BigInt(Math.floor(Date.now() / 1000) - 7200) })
        // a JSON-RPC error (not a thrown fetch), so the client's network retries don't kick in
        else return { jsonrpc: '2.0', id: r.id, error: { code: -32000, message: `unexpected call ${functionName}` } }
      } else if (r.method === 'eth_getLogs') result = []
      else return { jsonrpc: '2.0', id: r.id, error: { code: -32601, message: `unexpected ${r.method}` } }
      return { jsonrpc: '2.0', id: r.id, result }
    }
    return new Response(JSON.stringify(Array.isArray(reqs) ? reqs.map(one) : one(reqs)))
  }) as typeof fetch
  return calls
}

test('anchorOnce skips when the consortium head is not newer than the last anchor', async () => {
  const calls = scriptRpc(12n, 12n)
  const job = createAnchoringJob(config)
  assert.deepEqual(await job.anchorOnce(), { action: 'skipped', reason: 'not-newer', blockNumber: 12, latestAnchored: 12 })
  assert.ok(!calls.some(c => c.endsWith('eth_sendRawTransaction')))
  assert.ok(
    calls.every(c => !c.startsWith('consortium.test') || c.endsWith('eth_getBlockByNumber')),
    'never writes to the consortium',
  )
})

test('status reports lag and lateness', async () => {
  scriptRpc(20n, 12n)
  const { app } = createApp({ ...config, maxAgeSec: 3600, auth: { secret: SECRET } })
  const s = await (await app.request('/status', { headers: gov() })).json()
  assert.equal(s.consortiumHead, 20)
  assert.equal(s.latestAnchored, 12)
  assert.equal(s.lagBlocks, 8)
  assert.ok(s.ageSec >= 7200)
  assert.equal(s.late, true)
  assert.equal((await (await app.request('/health')).json()).anchorer, '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65')
})

test('every route but /health needs a pemerintah token for anchoring-job', async () => {
  const calls = scriptRpc(20n, 12n)
  const { app } = createApp({ ...config, auth: { secret: SECRET } })
  assert.equal((await app.request('/health')).status, 200)
  assert.equal((await app.request('/anchor', { method: 'POST' })).status, 401)
  assert.equal((await app.request('/status')).status, 401)
  assert.equal((await app.request('/anchor', { method: 'POST', headers: gov('kip-service') })).status, 401)
  const campus = signServiceToken(SECRET, { sub: 'admin.ksa', role: 'admin', program: 'KSA/S1-INFORMATIKA', aud: ANCHORING_AUDIENCE })
  assert.equal((await app.request('/anchor', { method: 'POST', headers: { authorization: `Bearer ${campus}` } })).status, 403)
  assert.ok(!calls.some(c => c.endsWith('eth_sendRawTransaction')))
  assert.throws(() => createApp({ ...config, auth: { secret: 'pendek' } }), /minimal 32/)
})

test('config: env names, defaults, and a deployment for another chain is refused', () => {
  const c = configFromEnv({
    ANCHOR_KEY: KEY,
    CONSORTIUM_RPC_URL: 'http://127.0.0.1:8545',
    PUBLIC_RPC_URL: 'http://127.0.0.1:9545',
    PUBLIC_CHAIN_ID: '84532',
    PUBLIC_DEPLOYMENT: 'contracts/deployments/public-84532.json',
    SERVICE_AUTH_SECRET: SECRET,
  })
  assert.equal(c.publicChainId, 84532)
  assert.equal(c.intervalMs, 30_000, 'a local public chain anchors every 30 s')
  assert.equal(c.skipIdle, true)
  assert.deepEqual(c.requests, { delayMs: 1000, minGapMs: 0 })
  assert.equal(c.port, 4160)
  assert.throws(() => configFromEnv({}), /ANCHOR_KEY belum di-set|SERVICE_AUTH_SECRET/)
  assert.equal(c.auth.secret, SECRET)
  assert.throws(() => createAnchoringJob({ ...config, publicChainId: 8453 }), /bukan 8453/)
})

test('timing: 30 s on a local public chain, 300 s on a real L2, env overrides', () => {
  assert.equal(isLocalRpc('http://127.0.0.1:4702'), true)
  assert.equal(isLocalRpc('http://localhost:8546'), true)
  assert.equal(isLocalRpc('https://sepolia.base.org'), false)
  assert.equal(isLocalRpc('bukan url'), false)
  assert.deepEqual(timingFor('http://127.0.0.1:4702'), { intervalMs: 30_000, requestDelayMs: 1000, requestMinGapMs: 0 })
  assert.deepEqual(timingFor('https://sepolia.base.org'), { intervalMs: 300_000, requestDelayMs: 15_000, requestMinGapMs: 60_000 })
  assert.deepEqual(timingFor('https://sepolia.base.org', { INTERVAL_MS: '0', REQUEST_MIN_GAP_MS: '5000' }), {
    intervalMs: 0,
    requestDelayMs: 15_000,
    requestMinGapMs: 5000,
  })
  assert.throws(() => timingFor('https://sepolia.base.org', { INTERVAL_MS: 'lima menit' }), /INTERVAL_MS harus angka/)
  const base = { ANCHOR_KEY: KEY, CONSORTIUM_RPC_URL: 'http://127.0.0.1:8545', PUBLIC_CHAIN_ID: '84532', SERVICE_AUTH_SECRET: SECRET }
  const remote = configFromEnv({
    ...base,
    PUBLIC_RPC_URL: 'https://sepolia.base.org',
    PUBLIC_DEPLOYMENT: 'docs/deployments/base-sepolia.json',
    PUBLIC_NETWORK_NAME: 'Base Sepolia',
    PUBLIC_EXPLORER_URL: 'https://sepolia.basescan.org/',
    SKIP_IDLE: '0',
  })
  assert.equal(remote.intervalMs, 300_000)
  assert.equal(remote.skipIdle, false)
  assert.deepEqual(remote.network, { name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org' })
  assert.deepEqual(remote.requests, { delayMs: 15_000, minGapMs: 60_000 })
})

test('request secrets: per program, malformed lists refused', () => {
  assert.deepEqual(parseRequestSecrets(undefined), {})
  assert.deepEqual(parseRequestSecrets('KSA/S1-INFORMATIKA=abc, KSB/S1-SI=def'), { 'KSA/S1-INFORMATIKA': 'abc', 'KSB/S1-SI': 'def' })
  assert.throws(() => parseRequestSecrets('tanpa-sama-dengan'), /ANCHOR_REQUEST_SECRETS/)
})

test('skipIdle: only empty consortium blocks since the last anchor → skipped; a transaction → anchors; force always anchors', async () => {
  let calls = scriptRpc(20n, 12n)
  const job = createAnchoringJob({ ...config, skipIdle: true })
  assert.deepEqual(await job.anchorOnce(), { action: 'skipped', reason: 'idle', blockNumber: 20, latestAnchored: 12 })
  assert.ok(!calls.some(c => c.endsWith('eth_sendRawTransaction')))
  // blocks 13..20 are remembered as empty: the next round only reads the new head
  calls = scriptRpc(21n, 12n)
  assert.equal((await job.anchorOnce()).action, 'skipped')
  assert.equal(calls.filter(c => c === 'consortium.test:eth_getBlockByNumber').length, 3, 'latest, the anchored block, block 21')

  // a busy block: the job goes on to simulate anchor(), which this scripted RPC refuses
  calls = scriptRpc(22n, 12n, [22n])
  await assert.rejects(job.anchorOnce())
  assert.ok(calls.some(c => c === 'public.test:eth_call'))
  calls = scriptRpc(23n, 12n)
  await assert.rejects(job.anchorOnce({ force: true }), 'forced: no idle check, straight to anchor()')
  assert.equal(calls.filter(c => c === 'consortium.test:eth_getBlockByNumber').length, 1)
})

test('POST /anchor/request: pemerintah or a campus with its own request secret; coalesced into one scheduled anchor', async () => {
  const calls = scriptRpc(20n, 12n)
  const KSA = 'KSA/S1-INFORMATIKA'
  const REQ = 'r'.repeat(40)
  const { app, close } = createApp({
    ...config,
    auth: { secret: SECRET, requestSecrets: { [KSA]: REQ } },
    requests: { delayMs: 60_000, minGapMs: 0 },
  })
  try {
    const campus = (secret: string, program = KSA) =>
      signServiceToken(secret, { sub: 'campus-adapter', role: 'admin', program, aud: ANCHORING_AUDIENCE })
    const req = (token?: string) =>
      app.request('/anchor/request', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} })
    assert.equal((await req()).status, 401)
    assert.equal((await req(campus('x'.repeat(40)))).status, 401, 'unknown secret')
    assert.equal((await req(campus(REQ, 'KSB/S1-SISTEM-INFORMASI'))).status, 401, 'another program with this secret')
    assert.equal((await req(campus(SECRET))).status, 403, 'a campus token signed with the service secret')
    const first = await req(campus(REQ))
    assert.equal(first.status, 202)
    const second = await (await req(gov().authorization.slice(7))).json()
    assert.equal(second.at, (await first.json()).at, 'coalesced into the same scheduled anchor')
    // the request secret opens nothing else
    assert.equal((await app.request('/anchor', { method: 'POST', headers: { authorization: `Bearer ${campus(REQ)}` } })).status, 401)
    assert.ok(!calls.some(c => c.endsWith('eth_sendRawTransaction')))
  } finally {
    close()
  }
  assert.throws(
    () => createApp({ ...config, auth: { secret: SECRET, requestSecrets: { [KSA]: 'pendek' } } }),
    /minimal 32|secret permintaan/,
  )
})
