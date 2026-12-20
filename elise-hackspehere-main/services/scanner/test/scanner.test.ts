import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SCANNER_AUDIENCE, signServiceToken, type TokenSubject } from '@elise/service-auth'
import { createApp } from '../src/index.ts'

const SECRET = 's'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'

// Stub mesin pemindai: records the last request and replies with canned JSON/markdown so the
// proxy can be tested tanpa mesin berjalan.
let lastUrl = ''
let lastInit: RequestInit | undefined
const realFetch = globalThis.fetch
function stubEngine(handler: (url: string, init?: RequestInit) => Response) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    lastUrl = String(input)
    lastInit = init
    return handler(String(input), init)
  }) as typeof fetch
}
const restoreFetch = () => {
  globalThis.fetch = realFetch
}

const { app } = createApp({ engine: { url: 'http://mesin.test', token: 'secret-bearer' }, auth: { secret: SECRET } })

const tok = (s: TokenSubject, aud = SCANNER_AUDIENCE) => signServiceToken(SECRET, { ...s, aud })
const call = (method: string, path: string, token?: string, body?: unknown) =>
  app.request(path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const gov = { sub: 'kemdikti', role: 'pemerintah' } as const
const admin = { sub: 'admin.ksa', role: 'admin', program: KSA } as const

test('/health is public; everything else needs a government token', async () => {
  assert.equal((await call('GET', '/health')).status, 200)
  assert.equal((await call('POST', '/scan')).status, 401) // no token
  assert.equal((await call('POST', '/scan', tok(gov, 'kip-service'), { url: 'x' })).status, 401) // wrong audience
  assert.equal((await call('POST', '/scan', tok(admin), { url: 'https://a.test' })).status, 403) // not pemerintah
})

test('proxies verify/init to the engine with the bearer and returns its JSON', async () => {
  stubEngine(() =>
    Response.json({
      domain: 'contoh.id',
      token: 'abc',
      verified: false,
      dns_name: 'contoh.id',
      dns_type: 'TXT',
      dns_value: 'elise-site-verification=abc',
      file_url: 'https://contoh.id/.well-known/elise-verify.txt',
      file_body: 'abc',
      instructions: 'x',
    }),
  )
  try {
    const res = await call('POST', '/verifikasi/init', tok(gov), { url: 'https://contoh.id' })
    assert.equal(res.status, 200)
    const data = (await res.json()) as { domain: string }
    assert.equal(data.domain, 'contoh.id')
    assert.equal(lastUrl, 'http://mesin.test/api/scan/verify/init')
    const headers = (lastInit?.headers ?? {}) as Record<string, string>
    assert.equal(headers.authorization, 'Bearer secret-bearer')
  } finally {
    restoreFetch()
  }
})

test('url is required for start, and the report comes back as markdown', async () => {
  assert.equal((await call('POST', '/scan', tok(gov), {})).status, 400)
  stubEngine(() => new Response('# Report\nRemediation here', { status: 200, headers: { 'content-type': 'text/markdown' } }))
  try {
    const res = await call('GET', '/scan/42/laporan', tok(gov))
    assert.equal(res.status, 200)
    const data = (await res.json()) as { taskId: string; markdown: string }
    assert.equal(data.taskId, '42')
    assert.match(data.markdown, /Remediation/)
  } finally {
    restoreFetch()
  }
})

test('an engine error surfaces its status to the caller', async () => {
  stubEngine(() => Response.json({ error: 'ownership not verified' }, { status: 403 }))
  try {
    const res = await call('POST', '/scan', tok(gov), { url: 'https://contoh.id', mode: 'active' })
    assert.equal(res.status, 403)
    const data = (await res.json()) as { error: string }
    assert.match(data.error, /ownership/)
  } finally {
    restoreFetch()
  }
})

test('findings proxy returns the engine findings for a scan', async () => {
  stubEngine(() =>
    Response.json([
      { id: '7', vulnclass: 'sqli', name: 'SQL Injection', severity: 'critical', status: 'confirmed', summary: 's', evidence: 'e' },
    ]),
  )
  try {
    const res = await call('GET', '/scan/42/temuan', tok(gov))
    assert.equal(res.status, 200)
    const data = (await res.json()) as { severity: string }[]
    assert.equal(data.length, 1)
    assert.equal(data[0]?.severity, 'critical')
    assert.equal(lastUrl, 'http://mesin.test/api/exploration/findings?task=42')
  } finally {
    restoreFetch()
  }
})
