// Remediation of security-scan findings in a real browser, without a chain: a fake scan engine (one finished scan,
// two findings, retests whose verdict the test sets), services/scanner and services/ai-assistant (deterministic fake
// model) in-process, and the portal. A government officer generates fix steps (AI draft, labelled), assigns an owner,
// moves the finding to "ready for retest", starts the offered retest; the engine says "fixed" and the finding becomes
// "Fixed, confirmed by retest", counted in the summary and in the remediation plan export. The Main Agent indicator
// reads /api/keamanan/[id]/chat-status.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as aiApp } from '@elise/ai-assistant'
import { fakeAiProvider } from '@elise/ai-assistant/fake'
import { createApp as scannerApp } from '@elise/scanner'
import type { Browser, Page } from 'playwright-core'
import { cleanup, listen, onCleanup } from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { launchBrowser } from '../src/verifier.ts'

const SECRET = { SCANNER: 'rahasia-portal-pemindai-e2e-remediasi-0000001', AI: 'rahasia-portal-layanan-ai-e2e-remediasi-00002' }
const DEMO_PASSWORD = 'sandi-demo-e2e-remediasi-2026'
const SCAN = 'scan-e2e-1'
// found ten days ago: the critical finding (3 days) is overdue, the low one (90 days) is not
const DAY = 86_400_000
const FIRST_SEEN = new Date(Date.now() - 10 * DAY).toISOString()
/** first seen + days, as a calendar day in WIB (UTC+7), like services/scanner computes it */
const deadline = (days: number) => new Date(Date.parse(FIRST_SEEN) + 7 * 3_600_000 + days * DAY).toISOString().slice(0, 10)

const FINDINGS = [
  {
    id: 'node-2',
    finding_id: 'F-2',
    vulnclass: 'misconfig',
    name: 'Missing HSTS header',
    severity: 'low',
    status: 'confirmed',
    summary: 'The site does not send Strict-Transport-Security.',
    evidence: 'GET / HTTP/1.1\nHost: siakad.contoh.ac.id\n\nHTTP/1.1 200 OK',
    ts: FIRST_SEEN,
  },
  {
    id: 'node-1',
    finding_id: 'F-1',
    vulnclass: 'sqli',
    name: 'SQL injection in the KRS filter',
    severity: 'critical',
    status: 'confirmed',
    summary: 'The semester parameter of /api/krs/{id} is joined into an SQL query.',
    evidence: "GET /api/krs/1042?semester=20251' HTTP/1.1\nHost: siakad.contoh.ac.id\n\nHTTP/1.1 500\nYou have an error in your SQL syntax",
    ts: FIRST_SEEN,
  },
]

type Retest = {
  id: number
  finding_id: number
  status: string
  verdict: string
  notes: string
  summary: string
  evidence: string
  error: string
  created_at: string
  finished_at: string | null
}
const retests = new Map<string, Retest[]>()
let retestPosts = 0

/** The scan engine's API, only what services/scanner reads. */
function fakeEngine() {
  return {
    fetch: async (req: Request) => {
      const u = new URL(req.url)
      const p = u.pathname
      const task = { id: SCAN, name: 'SIAKAD Kampus Simulasi A', status: 'done', category_name: 'Web2 Scan', created_at: FIRST_SEEN }
      if (p === '/api/tasks') return Response.json({ tasks: [task] })
      if (p === `/api/tasks/${SCAN}`) return Response.json(task)
      if (p === `/api/tasks/${SCAN}/chat/status`) return Response.json({ running: true })
      if (p === `/api/tasks/${SCAN}/scope`) return Response.json({ scope: [{ kind: 'domain', domain: 'siakad.contoh.ac.id' }] })
      if (p === '/api/exploration/findings') return Response.json(u.searchParams.get('task') === SCAN ? FINDINGS : [])
      const retest = /^\/api\/exploration\/findings\/(F-\d)\/retests$/.exec(p)
      if (retest) {
        const fid = retest[1] as string
        const list = retests.get(fid) ?? []
        if (req.method === 'POST') {
          retestPosts++
          const r: Retest = {
            id: list.length + 1,
            finding_id: Number(fid.slice(2)),
            status: 'pending',
            verdict: '',
            notes: ((await req.json()) as { notes?: string }).notes ?? '',
            summary: '',
            evidence: '',
            error: '',
            created_at: new Date().toISOString(),
            finished_at: null,
          }
          retests.set(fid, [...list, r])
          return Response.json({ retest: r, created: true }, { status: 201 })
        }
        return Response.json({ retests: list })
      }
      const detail = /^\/api\/exploration\/findings\/(F-\d)$/.exec(p)
      if (detail) {
        const f = FINDINGS.find(x => x.finding_id === detail[1])
        return f
          ? Response.json({ ...f, report: '## Fix\nUse prepared statements.' })
          : Response.json({ error: 'not found' }, { status: 404 })
      }
      if (p === '/api/assets') return Response.json({ assets: [] })
      if (p === '/api/exploration/activity') return Response.json({ items: [] })
      if (p === '/api/llm/records/by-model') return Response.json({ models: [] })
      if (p === '/api/exploration/graph') return Response.json({ nodes: [], edges: [] })
      if (p === '/api/intercept/history') return Response.json({ items: [] })
      if (p === '/api/report') return new Response('# Report\n', { headers: { 'content-type': 'text/markdown' } })
      return Response.json({ error: `fake engine: ${req.method} ${p}` }, { status: 404 })
    },
  }
}

let browser: Browser | string
let web = ''
let portalLog: () => string = () => ''

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const tmp = mkdtempSync(join(tmpdir(), 'elise-remediasi-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const engine = await listen(fakeEngine())
    const ai = aiApp({ auth: { secret: SECRET.AI }, provider: fakeAiProvider(), dataDir: join(tmp, 'ai') })
    onCleanup(() => ai.close())
    const aiUrl = await listen(ai.app)
    const scanner = scannerApp({
      engine: { url: engine },
      auth: { secret: SECRET.SCANNER },
      dataDir: join(tmp, 'scanner'),
      ai: { url: aiUrl, secret: SECRET.AI },
    })
    onCleanup(() => scanner.store.close())
    const scannerUrl = await listen(scanner.app)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-remediasi-e2e-0000000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      SCANNER_URL: scannerUrl,
      SCANNER_SECRET: SECRET.SCANNER,
    })
    web = portal.url
    portalLog = portal.log
  },
  { timeout: 600_000 },
)

after(cleanup)

async function signIn(login: string): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1440, height: 1000 } })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  return page
}

test('remediation: AI steps, owner, ready for retest → retest → verified fixed; summary, export and Main Agent status', {
  timeout: 300_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const page = await signIn('lldikti')

  // the Main Agent indicator has its route now
  await page.goto(`${web}/pemerintah/keamanan/${SCAN}`)
  const status = await page.evaluate(async id => (await fetch(`/api/keamanan/${id}/chat-status`)).json(), SCAN)
  assert.deepEqual(status, { running: true, available: true })
  await page.getByText('Main Agent active').first().waitFor()

  await page.locator('[data-tab="temuan"]').click()
  const card = page.locator('li', { has: page.locator('h3', { hasText: 'SQL injection in the KRS filter' }) })
  await card.locator('[data-finding-toggle]').click()
  const rem = page.locator('[data-remediation="F-1"]')
  await rem.waitFor()
  assert.equal(await rem.getAttribute('data-remediation-state'), 'open', portalLog().slice(-2000))
  // critical: 3 days from first seen, already passed
  assert.equal(await rem.locator('input[name="deadline"]').inputValue(), deadline(3))
  assert.equal(await rem.getAttribute('data-overdue'), '1')
  await rem.locator('[data-overdue-badge]').waitFor()

  // fix steps: generated on request, labelled as an AI draft, numbered, with references
  await rem.locator('[data-action="generate"]').click()
  await rem.locator('[data-steps="ai"]').waitFor({ timeout: 60_000 })
  assert.match(await rem.locator('[data-draft-label="ai"]').innerText(), /AI draft — review before use/)
  assert.ok((await rem.locator('[data-step]').count()) >= 3)
  assert.match(await rem.locator('[data-step="1"]').innerText(), /Review the code that handles GET \/api\/krs\/1042/)
  assert.ok((await rem.locator('a[href^="https://"]').count()) >= 1)

  // regenerate asks first
  await rem.locator('[data-action="regenerate"]').click()
  await rem.getByRole('alertdialog').waitFor()
  await rem.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()

  // owner and deadline, then the status moves
  await rem.locator('input[name="owner"]').fill('Campus IT (Pak Budi)')
  await rem.locator('input[name="deadline"]').fill('2026-12-31')
  await rem.locator(`form[data-form="remediation-F-1"] button[type="submit"]`).click()
  await rem.locator('[data-remediation-msg="ok"]').waitFor()
  assert.equal(await rem.getAttribute('data-overdue'), '0')
  await rem.locator('[data-action="start"]').click()
  await page.waitForSelector('[data-remediation="F-1"][data-remediation-state="in_progress"]')
  await rem.locator('[data-action="ready"]').click()
  await rem.locator('[data-retest-offer]').waitFor()
  assert.equal(await rem.getAttribute('data-remediation-state'), 'ready_for_retest')
  await rem.locator('[data-action="retest-offer"]').click()
  await rem.locator('[data-remediation-msg="ok"]', { hasText: 'Retest started' }).waitFor()
  assert.equal(retestPosts, 1)
  await rem.locator('[data-history] summary').click()
  const history = await rem.locator('[data-history]').innerText()
  assert.match(history, /lldikti assigned it to Campus IT \(Pak Budi\)/)
  assert.match(history, /lldikti changed the status from Open to Being fixed/)
  assert.match(history, /lldikti generated fix steps \(AI draft\)/)
  assert.match(history, /lldikti started a retest/)

  // the engine's verdict arrives: the Retest tab reads it and the finding is verified fixed
  const r1 = retests.get('F-1')?.[0] as Retest
  Object.assign(r1, {
    status: 'completed',
    verdict: 'fixed',
    summary: 'Prepared statement in place',
    finished_at: new Date().toISOString(),
  })
  await page.locator('[data-tab="retest"]').click()
  await page.waitForSelector('[data-retest-remediation="verified_fixed"]', { timeout: 30_000 })

  // summary panel counts: one fixed, none overdue (new deadline; the low finding has 90 days), none waiting
  await page.locator('[data-tab="sesi"]').click()
  const count = (k: string) => page.locator(`[data-section="remediation-summary"] [data-remediation-count="${k}"] [data-count]`).innerText()
  assert.deepEqual([(await count('fixed')).trim(), (await count('overdue')).trim(), (await count('awaiting')).trim()], ['1', '0', '0'])
})

test('remediation plan export: CSV in the viewer language with status, owner, deadline and steps; PDF', {
  timeout: 120_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const page = await signIn('pddikti')
  const csv = await page.request.get(`${web}/pemerintah/keamanan/${SCAN}/ekspor?format=csv`)
  assert.equal(csv.status(), 200, portalLog().slice(-2000))
  assert.match(csv.headers()['content-disposition'] ?? '', /remediation-plan-\d{4}-\d{2}-\d{2}\.csv/)
  const text = await csv.text()
  assert.match(text, /^﻿Severity,Finding,Status,Who fixes it,Deadline,Overdue,Steps from,Steps\r\n/)
  assert.match(
    text,
    /Critical,SQL injection in the KRS filter,"Fixed, confirmed by retest",Campus IT \(Pak Budi\),2026-12-31,No,AI draft \(review before use\),"1\. Review the code/,
  )
  assert.ok(text.includes(`Low,Missing HSTS header,Open,,${deadline(90)},No,No steps yet,`), text)
  const pdf = await page.request.get(`${web}/pemerintah/keamanan/${SCAN}/ekspor?format=pdf`)
  assert.equal(pdf.headers()['content-type'], 'application/pdf')
  assert.equal((await pdf.body()).subarray(0, 5).toString(), '%PDF-')

  // signed out: nothing
  const anon = await (browser as Browser).newContext()
  onCleanup(() => anon.close())
  assert.equal((await anon.request.get(`${web}/pemerintah/keamanan/${SCAN}/ekspor?format=csv`)).status(), 404)
  assert.equal((await anon.request.get(`${web}/api/keamanan/${SCAN}/chat-status`)).status(), 401)
})
