import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConfig } from '../lib/config.ts'
import { openSupabaseDb, supabaseHeaders } from '../lib/db-supabase.ts'

const SECRET = 'x'.repeat(32)
const URL_BASE = 'https://demo.supabase.co'

test('supabaseHeaders: sends Authorization only for legacy JWT keys', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig'
  assert.deepEqual(supabaseHeaders(jwt), { apikey: jwt, Authorization: `Bearer ${jwt}` })

  const modern = 'sb_secret_example_123456'
  assert.deepEqual(supabaseHeaders(modern), { apikey: modern })
})

test('config: parses optional Supabase settings and validates pairs', () => {
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: SECRET }).supabase, null)
  assert.deepEqual(
    parseConfig({
      ELISE_SESSION_SECRET: SECRET,
      SUPABASE_URL: 'https://abc.supabase.co/',
      SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc',
    }).supabase,
    { url: 'https://abc.supabase.co', serviceKey: 'sb_secret_abc' },
  )
  assert.deepEqual(
    parseConfig({
      ELISE_SESSION_SECRET: SECRET,
      NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SECRET_KEY: 'sb_secret_xyz',
    }).supabase,
    { url: 'https://abc.supabase.co', serviceKey: 'sb_secret_xyz' },
  )
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: SECRET, SUPABASE_URL: 'https://abc.supabase.co' }), /SUPABASE_SERVICE_ROLE_KEY/)
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: SECRET, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc' }), /SUPABASE_URL/)
  assert.throws(
    () => parseConfig({ ELISE_SESSION_SECRET: SECRET, SUPABASE_URL: 'ftp://abc.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' }),
    /https:\/\//,
  )
})

test('openSupabaseDb: user lookup, wallet context join, RPC mutations, and schema error hints', async () => {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: string }[] = []
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const headers = (init?.headers ?? {}) as Record<string, string>
    const body = typeof init?.body === 'string' ? init.body : undefined
    calls.push({ method, url, headers, body })

    if (url.includes('/rest/v1/users?') && url.includes('login_lower=eq.admin.ksa')) {
      return new Response(
        JSON.stringify([
          {
            id: 7,
            login: 'admin.ksa',
            name: 'Admin',
            role: 'admin',
            program: 'KSA/S1-INFORMATIKA',
            nim: null,
            agency: null,
            wallet: null,
            superadmin: false,
            password_hash: 'h',
            session_version: 2,
            created_at: '2026-12-27T00:00:00Z',
            active: true,
            created_by: null,
          },
        ]),
        { status: 200 },
      )
    }
    if (url.includes('/rest/v1/users?') && url.includes('nim_upper=eq.2305110002')) {
      return new Response(
        JSON.stringify([
          {
            wallet: '0x0000000000000000000000000000000000000001',
            wallet_contexts: [{ context: 'fund', address: '0x0000000000000000000000000000000000000002' }],
          },
        ]),
        { status: 200 },
      )
    }
    if (url.includes('/rest/v1/users?select=id') && method === 'POST') {
      return new Response(JSON.stringify([{ id: 42 }]), { status: 201 })
    }
    if (url.includes('/rest/v1/users?select=id&limit=1') && method === 'HEAD') {
      return new Response(null, { status: 200, headers: { 'content-range': '0-0/13' } })
    }
    if (url.includes('/rest/v1/rpc/elise_consume_password_link')) {
      return new Response(JSON.stringify(null), { status: 200 })
    }
    if (url.includes('/rest/v1/rpc/elise_create_password_link')) {
      return new Response(null, { status: 204 })
    }
    if (url.includes('/rest/v1/missing')) {
      return new Response(JSON.stringify({ code: 'PGRST205', message: 'table not found' }), { status: 404 })
    }
    return new Response(JSON.stringify([]), { status: 200 })
  }) as typeof fetch

  const db = openSupabaseDb({ url: URL_BASE, serviceKey: 'sb_secret_test' }, mockFetch)

  const user = await db.userByLogin('  ADMIN.KSA  ')
  assert.equal(user?.id, 7)
  assert.equal(user?.login, 'admin.ksa')
  assert.equal(calls[0]?.headers.apikey, 'sb_secret_test')
  assert.equal(calls[0]?.headers.Authorization, undefined)

  assert.equal(await db.walletByNim('2305110002', 'fund'), '0x0000000000000000000000000000000000000002')
  assert.equal(await db.walletByNim('2305110002', 'card'), '0x0000000000000000000000000000000000000001')

  const createdId = await db.createUser({
    login: 'dosen.baru',
    name: 'Dosen Baru',
    role: 'dosen',
    program: 'KSA/S1-INFORMATIKA',
    passwordHash: 'h',
  })
  assert.equal(createdId, 42)
  assert.equal(await db.count(), 13)

  const token = await db.createPasswordLink(42, 'setup', 'admin.ksa', 1000)
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  const rpcCall = calls.find(c => c.url.includes('elise_create_password_link'))
  assert.ok(rpcCall?.body && !rpcCall.body.includes(token), 'raw token must never be sent to Supabase')

  assert.equal(await db.consumePasswordLink(token, 'new-hash', 1001), null)

  await assert.rejects(
    () => db.createUser({ login: 'bad', name: 'Bad', role: 'mahasiswa', program: 'KSA/S1-INFORMATIKA', passwordHash: 'h' }),
    /NIM/,
  )
})
