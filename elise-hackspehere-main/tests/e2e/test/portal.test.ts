// The portal in a real browser against real services on real chains. The portal holds no chain keys: every action
// goes to campus-adapter or pddikti-attester with a short-lived token signed for that service.
// KSA admin reports → PDDikti processes the queue → SELARAS; admin records a yudisium, reports, PDDikti checks again,
// admin issues the diploma; the student reveals two courses and the public verifier finds the link valid.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as anchoringApp } from '@elise/anchoring-job'
import { createApp as campusApp } from '@elise/campus-adapter'
import type { ConsortiumDeployment, PublicDeployment } from '@elise/chain'
import { studentKey } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { PREVIOUS_SEMESTER, SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import {
  ANCHORING_AUDIENCE,
  addr,
  campusAudience,
  cleanup,
  deployConsortium,
  deployPublic,
  http,
  KEYS,
  KSA,
  KSB,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { buildVerifier, launchBrowser, serveStatic, writeVerifierConfig } from '../src/verifier.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa', [KSB]: 'rahasia-ksb' }
const SECRET = {
  [KSA]: 'rahasia-portal-kampus-a-untuk-e2e-000001',
  [KSB]: 'rahasia-portal-kampus-b-untuk-e2e-000002',
  PDDIKTI: 'rahasia-portal-pddikti-untuk-e2e-0000003',
  ANCHORING: 'rahasia-layanan-anchoring-untuk-e2e-00004',
}
const DEMO_PASSWORD = 'sandi-demo-e2e-2026'
const NIM = '2305110002'
// Siti's diploma-only address, derived from her demo wallet (0x2546…EEc30); the holder field is prefilled with it
const WALLET = addr(studentKey(NIM, 'diploma'))

let browser: Browser | string
let web = ''
let verifier = ''
let portalLog: () => string = () => ''
const url = { campusA: '', campusB: '', attester: '', anchoring: '' }

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub: PublicDeployment = deployPublic(publicChain.rpcUrl, publicChain.chainId)

    const tmp = mkdtempSync(join(tmpdir(), 'elise-portal-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }

    const siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const chain = { rpcUrl: consortium.rpcUrl, chainId: consortium.chainId, deployment: dep, rpcPollMs: 50 }
    const campus = (
      programCode: typeof KSA | typeof KSB,
      campusKey: `0x${string}`,
      dir: string,
      campusName: string,
      programTitle: string,
    ) => {
      const c = own(
        campusApp({
          ...chain,
          campusKey,
          programCode,
          siakadUrl: siakad,
          feederUrl: feeder,
          feederPassword: PW[programCode],
          dataDir: join(tmp, dir),
          campusName,
          programTitle,
          auth: { secret: SECRET[programCode] },
        }),
      )
      c.poll(300) // reveal the campus seal soon after PDDikti seals
      return listen(c.app)
    }
    url.campusA = await campus(KSA, KEYS.campusA, 'campus-a', 'Kampus Simulasi A', 'Sarjana Komputer (S1 Informatika)')
    url.campusB = await campus(KSB, KEYS.campusB, 'campus-b', 'Kampus Simulasi B', 'Sarjana Komputer (S1 Sistem Informasi)')
    url.attester = await listen(
      own(
        attesterApp({
          ...chain,
          authorityKey: KEYS.pddikti,
          feederUrl: feeder,
          feederPassword: PW.PDDIKTI,
          dataDir: join(tmp, 'attester'),
          auth: { secret: SECRET.PDDIKTI },
        }),
      ).app,
    )
    url.anchoring = await listen(
      own(
        anchoringApp({
          anchorKey: KEYS.anchorer,
          consortiumRpcUrl: consortium.rpcUrl,
          publicRpcUrl: publicChain.rpcUrl,
          publicChainId: publicChain.chainId,
          deployment: pub,
          rpcPollMs: 50,
          auth: { secret: SECRET.ANCHORING },
        }),
      ).app,
    )

    const dist = buildVerifier()
    writeVerifierConfig(
      dist,
      dep,
      pub,
      { consortium: consortium.rpcUrl, public: publicChain.rpcUrl },
      {
        [KSA]: { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
        [KSB]: { campus: 'Kampus Simulasi B', prodi: 'S1 Sistem Informasi' },
      },
    )
    verifier = await serveStatic(dist)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-untuk-e2e-0000000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: `${PREVIOUS_SEMESTER},${SEMESTER}`,
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
        [KSB]: { url: url.campusB, secret: SECRET[KSB], campus: 'Kampus Simulasi B', prodi: 'S1 Sistem Informasi' },
      }),
      ATTESTER_URL: url.attester,
      ATTESTER_SECRET: SECRET.PDDIKTI,
      VERIFIER_URL: verifier,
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

const contexts: BrowserContext[] = []
/** A fresh browser context signed in as `login`. */
async function signIn(login: string): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 } })
  contexts.push(ctx)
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

/** Submits the form and returns its result message; fails with the message if the action failed. */
async function submit(page: Page, form: string, label?: RegExp) {
  const f = page.locator(`form[data-form="${form}"]`)
  await (label ? f.getByRole('button', { name: label }) : f.locator('button[type="submit"]')).click()
  const msg = f.locator('[data-result]')
  await msg.waitFor({ timeout: 60_000 })
  const text = await msg.innerText()
  assert.equal(await msg.getAttribute('data-result'), 'ok', `${form}: ${text}\n${portalLog().slice(-2000)}`)
  return text
}

/** Reloads `path` until `selector` appears (chain state moves on in the background). */
async function until(page: Page, path: string, selector: string, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    await page.goto(`${web}${path}`)
    if (await page.locator(selector).count()) return
    if (Date.now() > end) throw new Error(`${selector} tidak muncul di ${path}:\n${await page.locator('main').innerText()}`)
    await page.waitForTimeout(500)
  }
}

async function processQueue() {
  const gov = await signIn('pddikti')
  await gov.goto(`${web}/pemerintah/antrean`)
  const text = await submit(gov, 'proses-antrean')
  assert.match(text, /checked, result locked/)
  return gov
}

const row = (program: string, semester: number) => `tr[data-row="${program}#${semester}"]`

test('portal: report → PDDikti queue → SELARAS → yudisium → diploma → student shares two courses → verifier valid', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  // KSA admin reports the earlier semester (first report: no reason needed)
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/pelaporan?semester=${PREVIOUS_SEMESTER}`)
  assert.equal(await admin.locator('form[data-form="lapor"] textarea[name="reason"]').count(), 0)
  // the grades people read; the fingerprint also holds one KTM and one scholarship entry per student
  assert.match(await submit(admin, 'lapor'), /locked on the ELISE network: 6 records/)
  const history = admin.locator('table[data-table="riwayat-laporan"] tbody tr').first()
  await admin.reload()
  assert.equal(await history.locator('[data-leaves]').innerText(), '6')
  assert.equal(await history.locator('[data-leaves]').getAttribute('data-leaves'), '12')
  assert.equal(await admin.locator('[data-section="status-semester"] [data-status]').getAttribute('data-status'), 'MENUNGGU')
  assert.equal(await admin.locator('[data-round]').getAttribute('data-round'), 'waiting-authority')

  // PDDikti processes the queue; the program status reads SELARAS straight from the chain
  let gov = await processQueue()
  await until(gov, '/pemerintah/status', `${row(KSA, PREVIOUS_SEMESTER)} [data-status="SELARAS"]`)
  assert.match(await gov.locator(row(KSB, SEMESTER)).innerText(), /Not reported yet/)

  // after the first report, a revision of that semester needs a reason
  await admin.goto(`${web}/kampus/pelaporan?semester=${PREVIOUS_SEMESTER}`)
  assert.equal(await admin.locator('[data-section="status-semester"] [data-status]').getAttribute('data-status'), 'SELARAS')
  assert.equal(await admin.locator('form[data-form="lapor"] textarea[name="reason"]').count(), 1)
  assert.equal(await admin.locator('table[data-table="riwayat-laporan"] tbody tr').count(), 1)

  // yudisium in SIAKAD through the adapter, then the graduation semester is reported and checked
  await admin.goto(`${web}/kampus/yudisium?semester=${SEMESTER}`)
  await admin.locator('form[data-form="yudisium"] select[name="nim"]').selectOption(NIM)
  assert.match(await submit(admin, 'yudisium'), new RegExp(`Graduation of ${NIM} recorded`))
  await admin.goto(`${web}/kampus/pelaporan?semester=${SEMESTER}`)
  assert.match(await submit(admin, 'lapor'), /locked on the ELISE network: 11 records/) // 9 grades + 2 YUDISIUM
  gov = await processQueue()
  await until(gov, '/pemerintah/status', `${row(KSA, SEMESTER)} [data-status="SELARAS"]`)

  // the admin issues the diploma; the holder wallet is prefilled from the student's account
  await until(admin, '/beranda', 'table[data-table="status-semester"] tr[data-row="20251"] [data-status="SELARAS"]')
  await admin.goto(`${web}/kampus/ijazah`)
  await admin.locator('form[data-form="terbitkan-ijazah"] select[name="nim"]').selectOption(NIM)
  assert.equal(await admin.locator('#holder').inputValue(), WALLET)
  assert.match(await submit(admin, 'terbitkan-ijazah'), new RegExp(`Diploma #1 for ${NIM} was issued`))
  await admin.reload()
  assert.match(await admin.locator(`table[data-table="ijazah"] tr[data-row="${NIM}"]`).innerText(), /Active/)
  const anchored = await http('POST', `${url.anchoring}/anchor`, undefined, {
    token: serviceToken(SECRET.ANCHORING, { sub: 'pddikti', role: 'pemerintah', aud: ANCHORING_AUDIENCE }),
  })
  assert.equal(anchored.body.action, 'anchored', JSON.stringify(anchored.body))

  // the student: proof links per course, then the diploma with two courses revealed
  const student = await signIn(NIM)
  await student.goto(`${web}/mahasiswa/nilai`)
  const proofLink = await student.locator('[data-proof-link="IF2201"]').getAttribute('href')
  assert.ok(proofLink?.startsWith(`${verifier}/nilai/#`), proofLink ?? '')
  await student.goto(`${web}/mahasiswa/ijazah`)
  for (const course of ['IF1102', 'IF2202']) await student.locator(`input[data-course="${course}"]`).check()
  const link = await student.locator('[data-diploma-link]').getAttribute('href')
  assert.ok(link?.startsWith(`${verifier}/ijazah/#`), link ?? '')
  // a QR when the package fits one, otherwise the page says why and offers the link
  await student.locator('img[data-qr], [data-qr-error]').first().waitFor()

  const check = await student.context().newPage()
  await check.goto(link as string)
  await check.locator('[data-phase="final"]').waitFor({ timeout: 60_000 })
  const text = await check.locator('main').innerText()
  assert.equal(await check.locator('[data-verdict]').first().getAttribute('data-verdict'), 'ok', text)
  assert.match(text, /This diploma is genuine and valid/)
  assert.deepEqual(
    await check
      .locator('tr[data-course]')
      .evaluateAll(rows => rows.map(r => `${r.getAttribute('data-course')}:${r.getAttribute('data-ok')}`)),
    ['IF1102:true', 'IF2202:true'],
  )
  assert.match(text, /3 other courses are not revealed/)

  await check.goto(proofLink as string)
  await check.locator('[data-phase="final"]').waitFor({ timeout: 60_000 })
  assert.match(await check.locator('main').innerText(), /This grade matches the verified report/)
})

test('portal and services refuse what a role may not do', { timeout: 120_000 }, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const studentToken = serviceToken(SECRET[KSA], { sub: NIM, role: 'mahasiswa', program: KSA, nim: NIM, aud: campusAudience(KSA) })
  const own = await http('GET', `${url.campusA}/proof?semester=${SEMESTER}&nim=${NIM}&course=IF2201`, undefined, { token: studentToken })
  assert.equal(own.status, 200, JSON.stringify(own.body))
  const other = await http('GET', `${url.campusA}/proof?semester=${SEMESTER}&nim=2305110001&course=IF2201`, undefined, {
    token: studentToken,
  })
  assert.equal(other.status, 403)
  assert.equal(
    (
      await http('GET', `${url.campusA}/diplomas/1`, undefined, {
        token: serviceToken(SECRET[KSA], {
          sub: '2305110003',
          role: 'mahasiswa',
          program: KSA,
          nim: '2305110003',
          aud: campusAudience(KSA),
        }),
      })
    ).status,
    403,
  )

  const ksbAdminAtKsa = serviceToken(SECRET[KSA], { sub: 'admin.ksb', role: 'admin', program: KSB, aud: campusAudience(KSA) })
  assert.equal(
    (await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'percobaan' }, { token: ksbAdminAtKsa })).status,
    403,
  )
  const signedForKsb = serviceToken(SECRET[KSB], { sub: 'admin.ksb', role: 'admin', program: KSB, aud: campusAudience(KSB) })
  assert.equal(
    (await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'percobaan' }, { token: signedForKsb })).status,
    401,
  )
  assert.equal((await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: null })).status, 401)

  // in the portal, the KSB admin only ever works on KSB; a student is kept out of campus and government pages
  const ksb = await signIn('admin.ksb')
  await ksb.goto(`${web}/kampus/pelaporan?semester=${SEMESTER}`)
  assert.match(await ksb.locator('header').first().innerText(), /KSB|Kampus Simulasi B/)
  assert.equal(await ksb.locator('[data-section="status-semester"] [data-round]').getAttribute('data-round'), 'none')
  await ksb.goto(`${web}/pemerintah/antrean`)
  assert.equal(new URL(ksb.url()).pathname, '/beranda')

  const student = await signIn('2305110003')
  for (const path of ['/kampus/pelaporan', '/kampus/ijazah', '/pemerintah/antrean']) {
    await student.goto(`${web}${path}`)
    assert.equal(new URL(student.url()).pathname, '/beranda', path)
  }
  await student.goto(`${web}/mahasiswa/ijazah`)
  assert.match(await student.locator('main').innerText(), /No active diploma yet/)

  // signed out: every portal page sends to the login page
  const anon = await (browser as Browser).newContext()
  onCleanup(() => anon.close())
  const p = await anon.newPage()
  await p.goto(`${web}/kampus/ijazah`)
  assert.equal(new URL(p.url()).pathname, '/masuk')
})
