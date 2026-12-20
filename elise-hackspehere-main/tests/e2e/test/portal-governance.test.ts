// Governance in a real browser against a real chain: the superadmin (Kemdikti, the council's only member and the
// guardian) proposes to rotate KSA's campus key from a template with a written reason, holds and re-approves it, and
// executes it once the timelock is over (anvil time moved forward); then pauses in an emergency. The public
// /transparansi page, without a login, shows both with the reason hashed again against the chain. LLDIKTI reads the
// same page but cannot act, in the portal or at the service. Each proposal carries a plain-language explanation that
// ai-assistant (a deterministic fake model here) wrote from the decoded call only, never from the reason.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as aiApp } from '@elise/ai-assistant'
import { fakeAiProvider } from '@elise/ai-assistant/fake'
import { academicAnchorAbi, type ConsortiumDeployment, connect, programIdOf, reasonHash } from '@elise/chain'
import { createApp as governanceApp } from '@elise/governance'
import { COUNCIL_DELAY_SEC, rpc, superadminKey } from '@elise/local'
import { GOVERNANCE_AUDIENCE } from '@elise/service-auth'
import type { Browser, Page } from 'playwright-core'
import { getAddress } from 'viem'
import { addr, cleanup, deployConsortium, http, KSA, listen, onCleanup, serviceToken, startAnvil } from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { launchBrowser } from '../src/verifier.ts'

const SECRET = 'rahasia-portal-governance-e2e-0000000001'
const AI_SECRET = 'rahasia-portal-governance-ai-e2e-0000000002'
const DEMO_PASSWORD = 'sandi-demo-e2e-tata-kelola-2026'
const NEW_KEY = getAddress('0x00000000000000000000000000000000000ca5a2')
const REASON = 'Kunci kampus KSA dilaporkan bocor oleh kampus sendiri (tiket insiden 2026-014, simulasi).'
const PAUSE_REASON = 'Kunci lama KSA mungkin masih dipakai pihak lain: hentikan semua penulisan sementara.'
const SHOTS = process.env.ELISE_SHOTS_DIR
const TECHNICAL = /PaymentLedger|EducationFund|AcademicAnchor|StudentCardRegistry|\bBANK\b|\bFUNDER\b|rotateIssuer|grantRole/

let browser: Browser | string
let web = ''
let governance = ''
let portalLog: () => string = () => ''
let dep: ConsortiumDeployment
let rpcUrl = ''
let chainId = 0

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    rpcUrl = consortium.rpcUrl
    chainId = consortium.chainId
    dep = deployConsortium(rpcUrl, chainId)
    // anvil funds dev accounts #0–#9 here; the superadmin is #10 (as in pnpm demo, which funds 20)
    await rpc(rpcUrl, 'anvil_setBalance', [addr(superadminKey()), '0x56bc75e2d63100000'])
    const tmp = mkdtempSync(join(tmpdir(), 'elise-tata-kelola-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))

    const gov = governanceApp({
      superadminKey: superadminKey(),
      rpcUrl,
      chainId,
      deployment: dep,
      rpcPollMs: 50,
      dataDir: join(tmp, 'governance'),
      labels: { [NEW_KEY]: 'Kunci baru KSA' },
      auth: { secret: SECRET },
    })
    onCleanup(() => gov.close())
    governance = await listen(gov.app)
    const ai = aiApp({ auth: { secret: AI_SECRET }, provider: fakeAiProvider(), dataDir: ':memory:' })
    onCleanup(() => ai.close())
    const aiUrl = await listen(ai.app)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-tata-kelola-e2e-000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      GOVERNANCE_URL: governance,
      GOVERNANCE_SECRET: SECRET,
      AI_ASSISTANT_URL: aiUrl,
      AI_ASSISTANT_SECRET: AI_SECRET,
      CONSORTIUM_RPC_URL: rpcUrl,
      CONSORTIUM_CHAIN_ID: String(chainId),
      CONSORTIUM_DEPLOYMENT: depFile,
    })
    web = portal.url
    portalLog = portal.log
  },
  { timeout: 600_000 },
)

after(cleanup)

async function newPage(): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  return page
}

async function signIn(login: string): Promise<Page> {
  const page = await newPage()
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  return page
}

/** Clicks a form's submit; done when it shows a result, or when it is gone (the action changed what the page offers). */
async function press(page: Page, form: string, want: 'ok' | 'error' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const end = Date.now() + 90_000
  for (;;) {
    if (!(await f.count())) {
      assert.equal(want, 'ok', `${form} hilang, padahal diharapkan galat`)
      return ''
    }
    const msg = f.locator('[data-result]')
    if (await msg.count()) {
      const text = await msg.innerText()
      assert.equal(await msg.getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
      return text
    }
    if (Date.now() > end) throw new Error(`${form}: tidak selesai dalam 90 detik`)
    await page.waitForTimeout(250)
  }
}

const stateOf = (page: Page, id: number) =>
  page.locator(`[data-proposal="${id}"] [data-proposal-state]`).getAttribute('data-proposal-state')

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

async function issuerOf(program: string) {
  const { client } = connect(rpcUrl, chainId)
  return client.readContract({ address: dep.anchor, abi: academicAnchorAbi, functionName: 'programIssuer', args: [programIdOf(program)] })
}

test('superadmin proposes, holds, approves and executes after the timelock; /transparansi shows it publicly; LLDIKTI only reads', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const campusKey = await issuerOf(KSA)

  // LLDIKTI: the same list, read-only; the service refuses its token too
  const lldikti = await signIn('lldikti')
  await lldikti.goto(`${web}/pemerintah/tata-kelola`)
  await lldikti.locator('[data-readonly]').waitFor()
  assert.equal(await lldikti.locator('form[data-form="usulan"]').count(), 0)
  assert.equal(await lldikti.locator('form[data-form="jeda"]').count(), 0)
  const lldiktiToken = serviceToken(SECRET, { sub: 'lldikti', role: 'pemerintah', aud: GOVERNANCE_AUDIENCE })
  const refused = await http('POST', `${governance}/proposals`, { template: 'unpause', reason: REASON }, { token: lldiktiToken })
  assert.equal(refused.status, 403)
  assert.equal((await http('POST', `${governance}/pause`, { reason: PAUSE_REASON }, { token: lldiktiToken })).status, 403)

  // superadmin: a proposal from the template, with a reason → on-chain, queued at once (its own approval)
  const sa = await signIn('superadmin')
  await sa.goto(`${web}/pemerintah/tata-kelola`)
  // the templates read as plain language; contract and role names are left to the technical details
  const options = await sa.locator('#template option').allInnerTexts()
  assert.ok(options.includes('Allow a new partner bank to record payments'), options.join(' | '))
  for (const o of options) assert.doesNotMatch(o, TECHNICAL, o)
  await sa.locator('#template').selectOption('grantFunder')
  assert.match(await sa.locator('form[data-form="usulan"]').innerText(), /Funder address/)
  await sa.locator('#template').selectOption('rotateIssuer')
  await sa.locator('#program').selectOption(KSA)
  await sa.locator('#account').fill(NEW_KEY)
  await sa.locator('#reason').fill(REASON)
  assert.match(await press(sa, 'usulan'), /Proposal #0 is recorded/)
  await sa.reload()
  assert.equal(await stateOf(sa, 0), 'QUEUED')
  // the new key's published name comes first, its address stays next to it
  assert.equal(
    await sa.locator('[data-proposal="0"] [data-summary]').innerText(),
    `Replace the campus key of ${KSA} with Kunci baru KSA (${NEW_KEY})`,
  )
  assert.ok(Number(await sa.locator('[data-proposal="0"] [data-countdown]').getAttribute('data-countdown')) > 0)
  // the automatic explanation: from the decoded call (effect + institution), never from the reason
  const explanation = sa.locator('[data-proposal="0"] [data-explanation]')
  assert.equal(await explanation.getAttribute('data-explanation'), 'ai')
  assert.equal(await explanation.getAttribute('data-explanation-match'), 'true')
  const explained = await explanation.innerText()
  assert.match(explained, /Automatic explanation \(AI\)\. The proposal data remains the main reference\./)
  assert.match(explained, /kunci/i)
  assert.ok(explained.includes(KSA))
  assert.doesNotMatch(explained, /bocor|tiket|2026-014/)
  assert.equal(await sa.locator('form[data-form="explain-0"]').count(), 0, 'stored once; nothing to generate again')
  await shot(sa, 'pemerintah-tata-kelola')

  // the campus it affects sees it on its home page, before it takes effect
  const admin = await signIn('admin.ksa')
  const notice = admin.locator('[data-section="perlu-perhatian"] li', { hasText: 'Governance proposal #0' })
  await notice.waitFor()
  assert.equal(await notice.locator('a[href="/transparansi"]').count(), 1)

  // hold (withdraw the approval) → pending; approve again → a fresh timelock
  await press(sa, 'revoke-approval-0')
  await sa.reload()
  assert.equal(await stateOf(sa, 0), 'PENDING')
  await press(sa, 'approve-0')
  await sa.reload()
  assert.equal(await stateOf(sa, 0), 'QUEUED')
  assert.equal(await sa.locator('form[data-form="execute-0"]').count(), 0, 'nothing to execute during the timelock')
  assert.equal(await issuerOf(KSA), campusKey)

  // the timelock passes (anvil time), then it executes
  await rpc(rpcUrl, 'evm_increaseTime', [COUNCIL_DELAY_SEC + 1])
  await rpc(rpcUrl, 'evm_mine')
  await sa.reload()
  assert.equal(await stateOf(sa, 0), 'READY')
  await press(sa, 'execute-0')
  await sa.reload()
  assert.equal(await stateOf(sa, 0), 'EXECUTED')
  assert.equal((await issuerOf(KSA)).toLowerCase(), NEW_KEY.toLowerCase())

  // emergency pause: immediate, the reason hash rides in the transaction
  await sa.locator('#pause-reason').fill(PAUSE_REASON)
  await press(sa, 'jeda')

  // public page, no session
  const visitor = await newPage()
  await visitor.goto(`${web}/transparansi`)
  const p0 = visitor.locator('[data-proposal="0"]')
  assert.equal(await stateOf(visitor, 0), 'EXECUTED')
  assert.equal(await p0.locator('[data-reason]').getAttribute('data-reason'), 'match')
  assert.equal(await p0.locator('[data-explanation]').getAttribute('data-explanation-match'), 'true')
  const p0Text = await p0.innerText()
  assert.match(p0Text, /The reason matches the fingerprint/)
  assert.ok(p0Text.includes(REASON))
  for (const label of ['Proposed', 'Waiting period started', 'Put into effect']) assert.match(p0Text, new RegExp(label))
  assert.equal(await p0.locator('h3').innerText(), 'Replace a campus key')
  assert.doesNotMatch(await p0.locator('[data-summary]').innerText(), TECHNICAL)
  assert.ok((await p0.innerHTML()).includes('AcademicAnchor'), 'the contract stays in the technical details')
  assert.ok((await p0.innerHTML()).includes(reasonHash(REASON)), 'the on-chain hash is shown for anyone to check')
  const pause = visitor.locator('[data-pause="paused"]')
  assert.equal(await pause.locator('[data-reason]').getAttribute('data-reason'), 'match')
  assert.ok((await pause.innerText()).includes(PAUSE_REASON))
  assert.equal(await visitor.locator('[data-paused]').getAttribute('data-paused'), 'ya')
  const keys = await visitor.locator(`[data-program="${KSA}"]`).innerText()
  assert.match(keys, /1× replaced/)
  assert.equal(await visitor.locator('[data-thresholds]').getAttribute('data-thresholds'), '1/0')
  assert.ok((await visitor.locator('[data-section="dewan"]').innerText()).includes('Superadmin Kemdikti'))
  await shot(visitor, 'transparansi')

  // LLDIKTI sees the executed proposal but still no buttons
  await lldikti.reload()
  assert.equal(await stateOf(lldikti, 0), 'EXECUTED')
  assert.equal(await lldikti.locator('form[data-form^="cancel-"], form[data-form^="execute-"]').count(), 0)
})
