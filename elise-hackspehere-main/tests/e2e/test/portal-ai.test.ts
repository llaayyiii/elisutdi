// The AI layer in a real browser, with the deterministic fake model (no model calls): services/ai-assistant runs
// in-process with every check after the model for real. The KSA admin records a yudisium whose SK states another IPK:
// the document check says "tidak cocok: IPK" before anything is recorded; submitted again it is recorded anyway and the
// mismatch stays on record for the government. A student asks the assistant about their own grades and is refused
// another student's NIM. A government officer's plain question becomes a whitelisted query with a checked table.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as aiApp } from '@elise/ai-assistant'
import { fakeAiProvider } from '@elise/ai-assistant/fake'
import { createApp as campusApp } from '@elise/campus-adapter'
import type { ConsortiumDeployment } from '@elise/chain'
import { demoPdf } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import type { Browser, Page } from 'playwright-core'
import { cleanup, deployConsortium, KEYS, KSA, listen, onCleanup, startAnvil } from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { launchBrowser } from '../src/verifier.ts'

const PW = { [KSA]: 'rahasia-ksa' }
const SECRET = { [KSA]: 'rahasia-portal-kampus-a-ai-e2e-0000000000001', AI: 'rahasia-portal-layanan-ai-e2e-000000000000002' }
const DEMO_PASSWORD = 'sandi-demo-e2e-ai-2026'
const SITI = '2305110002'

let browser: Browser | string
let web = ''
let portalLog: () => string = () => ''
let tmp = ''

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    tmp = mkdtempSync(join(tmpdir(), 'elise-ai-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const campus = own(
      campusApp({
        rpcUrl: consortium.rpcUrl,
        chainId: consortium.chainId,
        deployment: dep,
        rpcPollMs: 50,
        campusKey: KEYS.campusA,
        programCode: KSA,
        siakadUrl: siakad,
        feederUrl: feeder,
        feederPassword: PW[KSA],
        dataDir: join(tmp, 'campus-a'),
        auth: { secret: SECRET[KSA] },
        filesKey: 'kunci-berkas-kampus-a-untuk-e2e-ai-000000001',
      }),
    )
    const campusUrl = await listen(campus.app)
    const ai = await listen(own(aiApp({ auth: { secret: SECRET.AI }, provider: fakeAiProvider(), dataDir: join(tmp, 'ai') })).app)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-ai-e2e-000000000000000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: String(SEMESTER),
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: campusUrl, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
      }),
      AI_ASSISTANT_URL: ai,
      AI_ASSISTANT_SECRET: SECRET.AI,
      CONSORTIUM_RPC_URL: consortium.rpcUrl,
      CONSORTIUM_CHAIN_ID: String(consortium.chainId),
      CONSORTIUM_DEPLOYMENT: depFile,
    })
    web = portal.url
    portalLog = portal.log
  },
  { timeout: 600_000 },
)

after(cleanup)

async function signIn(login: string): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 } })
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

async function submit(page: Page, form: string, want: 'ok' | 'error') {
  const f = page.locator(`form[data-form="${form}"]`)
  const before = await f.locator('[data-result]').count()
  const previous = before ? await f.locator('[data-result]').innerText() : ''
  await f.locator('button[type="submit"]').click()
  const msg = f.locator('[data-result]')
  await page.waitForFunction(
    ([sel, prev]) => {
      const el = document.querySelector(`form[data-form="${sel}"] [data-result]`) as HTMLElement | null
      return !!el && el.innerText !== prev
    },
    [form, previous] as const,
    { timeout: 60_000 },
  )
  const text = await msg.innerText()
  assert.equal(await msg.getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
  return text
}

test('document check: an SK with another IPK is "tidak cocok" before recording; recorded anyway, the mismatch stays counted', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const sk = demoPdf('SK Yudisium 021/KSA/2026', [
    `Siti Rahmawati (${SITI}) dinyatakan lulus dengan IPK 3,10.`,
    'Ditetapkan 20 Januari 2026.',
    'Dekan, Dr. Budi Santoso',
  ])
  const skPath = join(tmp, 'sk-siti.pdf')
  writeFileSync(skPath, sk)

  const page = await signIn('admin.ksa')
  await page.goto(`${web}/kampus/yudisium?semester=${SEMESTER}`)
  assert.equal(await page.locator('[data-ai-check]').getAttribute('data-ai-check'), 'aktif')
  const form = page.locator('form[data-form="yudisium"]')
  await form.locator('select[name="nim"]').selectOption(SITI)
  await form.locator('input[name="gpa"]').fill('3.45')
  await form.locator('input[name="sk"]').setInputFiles(skPath)
  const first = await submit(page, 'yudisium', 'error')
  assert.match(first, /Document checker: no match\. Nothing has been recorded yet/)
  const panel = form.locator('[data-doc-check-panel="tidak_cocok"]')
  assert.match(await panel.innerText(), /No match: IPK/)
  assert.match(await panel.locator('[data-finding="IPK"]').innerText(), /document says\W*3,10\W*recorded data says\W*3,45/)

  // nothing was recorded yet: the documents page is still empty
  const docs = await page.context().newPage()
  await docs.goto(`${web}/kampus/dokumen`)
  assert.match(await docs.locator('main').innerText(), /No documents yet/)

  // the same form submitted again (values kept): recorded, and the check says it was recorded anyway
  const second = await submit(page, 'yudisium', 'ok')
  assert.match(second, /its decree is recorded on the ELISE network/)
  assert.match(second, /Recorded even though the document checker found a mismatch/)
  await docs.goto(`${web}/kampus/dokumen`)
  const badge = docs.locator('[data-doc-check="tidak_cocok"]')
  assert.match(await badge.innerText(), /No match: IPK/)
  assert.match(await docs.locator('[data-doc-check-row]').innerText(), /recorded anyway by the admin/)

  // the government sees the count per program, never the file
  const gov = await signIn('lldikti')
  await gov.goto(`${web}/pemerintah/status`)
  const row = gov.locator(`[data-section="pemeriksa-dokumen"] tr[data-row="${KSA}"]`)
  assert.equal((await row.locator('[data-count="mismatch"]').innerText()).trim(), '1')
  assert.equal((await row.locator('[data-count="proceeded"]').innerText()).trim(), '1')
})

test('student assistant: answers from the student own records; another NIM is refused', { timeout: 300_000 }, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const page = await signIn(SITI)
  await page.goto(`${web}/mahasiswa/asisten`)
  const ask = async (q: string) => {
    const n = await page.locator('[data-turn]').count()
    await page.locator('form[data-form="tanya-asisten"] textarea[name="question"]').fill(q)
    await page.locator('form[data-form="tanya-asisten"] button[type="submit"]').click()
    const turn = page.locator('[data-turn]').nth(n)
    await turn.locator('[data-answer], [role="alert"]').first().waitFor({ timeout: 60_000 })
    return turn
  }
  const own = await ask('What are my grades, and are they verified?')
  const answer = own.locator('[data-answer]')
  assert.equal(await answer.getAttribute('data-answer'), 'jawaban', portalLog().slice(-2000))
  assert.equal(await answer.getAttribute('data-origin'), 'ai')
  assert.match(await answer.locator('[data-answer-text]').innerText(), /Grade .*IF\d{4}.*Semester report status/)
  assert.ok((await answer.locator('[data-source^="N"]').count()) >= 1)

  const other = await ask('What grade did student 2305110001 get in IF2201?')
  assert.equal(await other.locator('[data-answer]').getAttribute('data-answer'), 'ditolak')
  assert.equal(await other.locator('[data-answer]').getAttribute('data-origin'), 'aturan')
  assert.match(await other.innerText(), /can only discuss your own data/)
})

test('tanya data: a plain question becomes a catalogue query, the table is computed, the summary is checked', {
  timeout: 300_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const page = await signIn('lldikti')
  await page.goto(`${web}/pemerintah/tanya`)
  await page.locator('form[data-form="tanya-data"] textarea[name="question"]').fill("Which documents don't match?")
  await page.locator('form[data-form="tanya-data"] button[type="submit"]').click()
  const result = page.locator('[data-tanya-result]')
  await result.waitFor({ timeout: 60_000 })
  assert.equal(await result.locator('[data-plan]').getAttribute('data-plan'), 'dokumen_tidak_cocok', portalLog().slice(-2000))
  const table = result.locator('table[data-table="tanya-hasil"]')
  assert.match(await table.innerText(), /Study program\s+Checked\s+Don't match/i)
  assert.match(await table.innerText(), /Kampus Simulasi A · S1 Informatika\s+1\s+1\s+0\s+1/)
  assert.equal(await result.locator('[data-summary-origin]').getAttribute('data-summary-origin'), 'ai')
  // the summary follows the interface language (English by default)
  assert.match(await result.locator('[data-summary]').innerText(), /^The table has 1 row\b/)

  // the same catalogue by hand, without AI
  await page.locator('details summary').click()
  await page.locator('form[data-form="tanya-manual"] select[name="query"]').selectOption('data_berbeda')
  await page.locator('form[data-form="tanya-manual"] button[type="submit"]').click()
  await page.locator('[data-plan="data_berbeda"]').waitFor({ timeout: 60_000 })
  assert.equal(await page.locator('[data-summary-origin]').getAttribute('data-summary-origin'), 'templat')
  assert.match(await page.locator('[data-summary]').innerText(), /for Programs whose data differs/)
})
