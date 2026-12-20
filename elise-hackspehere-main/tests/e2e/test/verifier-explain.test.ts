// "Jelaskan hasil ini / Explain this result" on the public verifier in headless Chromium. The verification itself runs
// in the browser against the chain; the optional explanation goes to services/ai-assistant (deterministic fake model)
// with only the structured outcome: kind, outcome, check marks, dates and the issuing institution. Never the file, its
// name or fingerprint. Indonesian and English; the AI service answers only the verifier's origin.

import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as aiApp } from '@elise/ai-assistant'
import { fakeAiProvider } from '@elise/ai-assistant/fake'
import { connect, documentRegistryAbi, programIdOf, send } from '@elise/chain'
import { sha256Hex } from '@elise/credentials'
import { verifierConfig } from '@elise/local'
import type { Browser, Page } from 'playwright-core'
import { keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { cleanup, deployConsortium, deployPublic, KEYS, KSA, listen, onCleanup, startAnvil } from '../src/harness.ts'
import { buildVerifier, launchBrowser, serveStatic } from '../src/verifier.ts'

const SECRET = 'rahasia-layanan-ai-verifier-explain-e2e-001'
const SK = new TextEncoder().encode('SK Yudisium Kampus Simulasi A No. 21/2026 (uji penjelasan)')

let browser: Browser | string
let base = ''
let aiUrl = ''

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub = deployPublic(publicChain.rpcUrl, publicChain.chainId)
    const conn = connect(consortium.rpcUrl, consortium.chainId)
    await send(conn, privateKeyToAccount(KEYS.campusA), {
      address: dep.documents,
      abi: documentRegistryAbi,
      functionName: 'record',
      args: [programIdOf(KSA), await sha256Hex(SK), 2, keccak256(toHex('yudisium:20251'))],
    })

    const dir = buildVerifier()
    base = await serveStatic(dir)
    const ai = aiApp({ auth: { secret: SECRET }, provider: fakeAiProvider(), dataDir: ':memory:', verifierOrigins: [base] })
    onCleanup(() => ai.close())
    aiUrl = await listen(ai.app)
    const config = verifierConfig(
      dep,
      pub,
      { consortium: consortium.rpcUrl, public: publicChain.rpcUrl },
      { [KSA]: { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' } },
      undefined,
      undefined,
      aiUrl,
    )
    writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2))
  },
  { timeout: 400_000 },
)

after(cleanup)

const skipWithoutBrowser = (t: TestContext) => {
  if (typeof browser === 'string') {
    t.skip(browser)
    return true
  }
  return false
}

async function check(page: Page, name: string, bytes: Uint8Array) {
  await page.goto(`${base}/dokumen/`)
  await page.locator('[data-testid="document-input"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) })
  await page.locator('[data-phase="final"]').waitFor({ timeout: 30_000 })
}

/** Switches the page to `lang` with the EN/ID toggle, then asks for the explanation in that language. */
async function explain(page: Page, lang: 'id' | 'en') {
  await page.locator(`[data-lang-toggle="${lang}"]`).click()
  await page.locator(`.explain button[data-lang="${lang}"]`).click()
  await page.locator(`.explain[data-explain="done"] .explain-text[lang="${lang}"]`).waitFor({ timeout: 30_000 })
  return {
    text: await page.locator('.explain-text').innerText(),
    label: await page.locator('[data-explain-label]').innerText(),
    origin: await page.locator('.explain-body').getAttribute('data-origin'),
  }
}

test('a recorded document: the verifier decides alone, then explains on request in Indonesian and English', async t => {
  if (skipWithoutBrowser(t)) return
  const page = await (browser as Browser).newPage()
  const sent: string[] = []
  page.on('request', r => {
    if (r.url().startsWith(aiUrl)) sent.push(r.postData() ?? '')
  })
  await check(page, 'sk-yudisium-siti.pdf', SK)
  // recorded, but no block holding it is anchored in this setup: valid on the ELISE network, awaiting the anchor
  assert.equal(await page.locator('[data-outcome]').getAttribute('data-outcome'), 'valid')
  assert.equal(await page.locator('[data-provisional]').getAttribute('data-provisional'), 'true')
  assert.equal(sent.length, 0, 'nothing goes to the AI service until asked')
  // English by default, with one button that asks in the page's language
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')
  assert.equal(await page.locator('.explain button').count(), 1)
  assert.equal(await page.locator('.explain button').innerText(), 'Explain this result')

  const id = await explain(page, 'id')
  assert.equal(id.origin, 'ai')
  assert.match(id.text, /tercatat di jaringan ELISE tetapi masih menunggu anchor ke jaringan publik/)
  assert.match(id.text, /Kampus Simulasi A · S1 Informatika/)
  assert.match(id.text, /Saran untuk HR/)
  assert.match(id.label, /Penjelasan otomatis \(AI\)/)
  assert.equal(await page.locator('.explain button').innerText(), 'Jelaskan hasil ini')

  const en = await explain(page, 'en')
  assert.equal(en.origin, 'ai')
  assert.match(en.text, /is recorded on the ELISE network but still awaiting its anchor on the public chain/)
  assert.match(en.text, /For HR/)
  assert.match(en.label, /Automatic explanation \(AI\)/)

  // only the structured outcome left the browser: no file name, no fingerprint, no file content
  assert.ok(sent.filter(Boolean).length >= 2)
  assert.deepEqual(
    sent.filter(Boolean).map(b => (JSON.parse(b) as { locale: string }).locale),
    ['id', 'en'],
  )
  const sha = (await sha256Hex(SK)).slice(2)
  for (const body of sent.filter(Boolean)) {
    const parsed = JSON.parse(body) as { locale: string; facts: Record<string, unknown> }
    assert.deepEqual(Object.keys(parsed).sort(), ['facts', 'locale'])
    assert.deepEqual(Object.keys(parsed.facts).sort(), ['checks', 'dates', 'issuer', 'kind', 'outcome'])
    assert.doesNotMatch(body, /siti|sk-yudisium|Yudisium Kampus/i)
    assert.equal(body.includes(sha), false)
  }
  await page.close()
})

test('a file that is not recorded: the explanation says it failed and what HR should do', async t => {
  if (skipWithoutBrowser(t)) return
  const page = await (browser as Browser).newPage()
  await check(page, 'ijazah-palsu.pdf', new TextEncoder().encode('%PDF-1.4 berkas yang tidak pernah dicatat'))
  assert.equal(await page.locator('[data-outcome]').getAttribute('data-outcome'), 'notFound')
  const en = await explain(page, 'en')
  assert.match(en.text, /is not recorded on the ELISE network/)
  assert.match(en.text, /[Ff]ailed/)
  await page.close()
})

test('the AI service answers only the verifier origin', async () => {
  const body = JSON.stringify({ locale: 'id', facts: { kind: 'dokumen', outcome: 'notFound', checks: [], dates: {}, issuer: null } })
  const other = await fetch(`${aiUrl}/public/verification/explain`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://bukan-verifier.example' },
    body,
  })
  assert.equal(other.status, 403)
  assert.equal(other.headers.get('access-control-allow-origin'), null)
})
