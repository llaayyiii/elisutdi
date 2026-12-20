import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ANCHORING_AUDIENCE, verifyServiceToken } from '@elise/service-auth'
import { ANCHORED_WRITES, configFromEnv, requestAnchor } from '../src/index.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const REQ = 'r'.repeat(40)

test('diploma and KTM writes ask for an anchor; other writes do not', () => {
  for (const p of ['/diplomas', '/diplomas/3/revoke', '/cards', '/cards/7/renew', '/cards/7/revoke']) assert.ok(ANCHORED_WRITES.test(p), p)
  for (const p of ['/reports', '/reveal', '/documents', '/diplomas/3', '/cards/7', '/payments/book']) assert.ok(!ANCHORED_WRITES.test(p), p)
})

test('requestAnchor: POST /anchor/request with a campus token signed by the request secret; failures never throw', async () => {
  const seen: { url: string; auth: string | null }[] = []
  const ok = (async (url: string, init: RequestInit) => {
    seen.push({ url, auth: new Headers(init.headers).get('authorization') })
    return new Response('{}', { status: 202 })
  }) as unknown as typeof fetch
  assert.equal(await requestAnchor({ url: 'http://anchoring.test/', secret: REQ }, KSA, ok), true)
  assert.equal(seen[0]?.url, 'http://anchoring.test/anchor/request')
  const v = verifyServiceToken(seen[0]?.auth?.slice(7) ?? '', { secret: REQ, audience: ANCHORING_AUDIENCE })
  assert.ok(v.ok)
  assert.equal(v.ok && v.claims.program, KSA)
  assert.equal(v.ok && v.claims.role, 'admin')
  const refused = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch
  const down = (async () => Promise.reject(new Error('ECONNREFUSED'))) as unknown as typeof fetch
  assert.equal(await requestAnchor({ url: 'http://anchoring.test', secret: REQ }, KSA, refused), false)
  assert.equal(await requestAnchor({ url: 'http://anchoring.test', secret: REQ }, KSA, down), false)
})

test('config: ANCHORING_URL needs ANCHOR_REQUEST_SECRET; without it no requests', () => {
  const env = {
    SERVICE_AUTH_SECRET: 's'.repeat(40),
    FILES_KEY: 'f'.repeat(64),
    CAMPUS_KEY: `0x${'1'.repeat(64)}`,
    PROGRAM_CODE: KSA,
    SIAKAD_URL: 'http://s',
    FEEDER_URL: 'http://f',
    FEEDER_PASSWORD: 'x',
    RPC_URL: 'http://r',
    CHAIN_ID: '31337',
    DEPLOYMENT: 'd.json',
  }
  assert.equal(configFromEnv(env).anchoring, undefined)
  assert.deepEqual(configFromEnv({ ...env, ANCHORING_URL: 'http://a', ANCHOR_REQUEST_SECRET: REQ }).anchoring, {
    url: 'http://a',
    secret: REQ,
  })
  assert.throws(() => configFromEnv({ ...env, ANCHORING_URL: 'http://a' }), /ANCHOR_REQUEST_SECRET/)
})
