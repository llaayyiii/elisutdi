// Documents and reports in a real browser against real services on real chains.
//
// 1. Printable diploma: Siti picks two courses, downloads the diploma as a PDF (one A4 landscape page plus a portrait
//    transcript of exactly those courses), prints it (one clean page without the transcript), and the QR link on the
//    sheet verifies in the public verifier. The campus opens the same printable view for its graduate.
// 2. Report exports: the payment audit as CSV through the export form (BOM, English headers by default, a clean receipt masked,
//    an unbooked one with its NIM) and the program status as an A4 PDF; the same routes refuse other personas.
// 3. Scholarship applications: Puslapdik opens a window, Dimas applies with a statement and a PDF, the KSA admin
//    verifies his enrolment (a graduate cannot be verified and is rejected with a reason), Puslapdik reads the document
//    and approves, and the authorization appears on EducationFund and on every side.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as anchoringApp } from '@elise/anchoring-job'
import { createApp as gatewayApp } from '@elise/bank-gateway'
import { createApp as campusApp } from '@elise/campus-adapter'
import type { ConsortiumDeployment, PublicDeployment } from '@elise/chain'
import { decodeDiplomaPackage } from '@elise/credentials'
import { createApp as kipApp } from '@elise/kip-service'
import { demoPdf } from '@elise/local'
import { createApp as bankApp } from '@elise/mock-bank'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { PREVIOUS_SEMESTER, SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, Page } from 'playwright-core'
import {
  ANCHORING_AUDIENCE,
  ATTESTER_AUDIENCE,
  BANK_GATEWAY_AUDIENCE,
  campusAudience,
  cleanup,
  deployConsortium,
  deployPublic,
  grant,
  http,
  KEYS,
  KIP_AUDIENCE,
  KSA,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { buildVerifier, launchBrowser, serveStatic, writeVerifierConfig } from '../src/verifier.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', PUSLAPDIK: 'rahasia-puslapdik', [KSA]: 'rahasia-ksa' }
const SECRET = {
  [KSA]: 'rahasia-portal-kampus-a-laporan-e2e-000001',
  PDDIKTI: 'rahasia-portal-pddikti-laporan-e2e-0000002',
  GATEWAY: 'rahasia-portal-gateway-laporan-e2e-0000003',
  KIP: 'rahasia-portal-puslapdik-laporan-e2e-000004',
  ANCHORING: 'rahasia-layanan-anchoring-laporan-e2e-0005',
}
const CALLBACK = 'rahasia-notifikasi-bank-kampus-a-laporan-e2e'
const BANK_CLIENT = { gateway: 'kunci-bank-gateway-laporan', puslapdik: 'kunci-bank-puslapdik-laporan' }
const DEMO_PASSWORD = 'sandi-demo-e2e-laporan-2026'
const SITI = '2305110002' // graduates in SEMESTER; her demo wallet is dev account #16
const SITI_WALLET = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30'
const AHMAD = '2305110001'
const DIMAS = '2305110003' // active; demo wallet dev account #18

let browser: Browser | string
let web = ''
let verifier = ''
let portalLog: () => string = () => ''
let tmp = ''
const url = { campusA: '', gateway: '', kip: '', bank: '' }

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub: PublicDeployment = deployPublic(publicChain.rpcUrl, publicChain.chainId)
    tmp = mkdtempSync(join(tmpdir(), 'elise-laporan-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const rpc = { rpcUrl: consortium.rpcUrl, chainId: consortium.chainId, deployment: dep, rpcPollMs: 50 }

    const siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const campus = own(
      campusApp({
        ...rpc,
        campusKey: KEYS.campusA,
        programCode: KSA,
        siakadUrl: siakad,
        feederUrl: feeder,
        feederPassword: PW[KSA],
        dataDir: join(tmp, 'campus-a'),
        campusName: 'Kampus Simulasi A',
        programTitle: 'Sarjana Komputer (S1 Informatika)',
        auth: { secret: SECRET[KSA] },
        bankCallbackSecret: CALLBACK,
        autoBook: false,
      }),
    )
    campus.poll(300)
    url.campusA = await listen(campus.app)
    const attester = await listen(
      own(
        attesterApp({
          ...rpc,
          authorityKey: KEYS.pddikti,
          feederUrl: feeder,
          feederPassword: PW.PDDIKTI,
          dataDir: join(tmp, 'attester'),
          auth: { secret: SECRET.PDDIKTI },
        }),
      ).app,
    )
    const anchoring = await listen(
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
    const bank = own(bankApp({ dbPath: join(tmp, 'bank.db'), clients: BANK_CLIENT }))
    url.bank = await listen(bank.app)
    url.gateway = await listen(
      own(
        gatewayApp({
          ...rpc,
          bankKey: KEYS.bank,
          bankUrl: url.bank,
          bankApiKey: BANK_CLIENT.gateway,
          dataDir: join(tmp, 'gateway'),
          auth: { secret: SECRET.GATEWAY },
          campuses: { [KSA]: { url: url.campusA, secret: CALLBACK } },
        }),
      ).app,
    )
    bank.bank.setWebhook(`${url.gateway}/bank/events`)
    url.kip = await listen(
      own(
        kipApp({
          ...rpc,
          funderKey: KEYS.puslapdik,
          feederUrl: feeder,
          feederUsername: 'PUSLAPDIK',
          feederPassword: PW.PUSLAPDIK,
          bankUrl: url.bank,
          bankApiKey: BANK_CLIENT.puslapdik,
          dataDir: join(tmp, 'kip'),
          auth: { secret: SECRET.KIP },
          filesKey: 'kunci-berkas-pengajuan-beasiswa-e2e-000000000001',
        }),
      ).app,
    )
    grant(url.campusA, SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    grant(attester, SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    grant(url.gateway, SECRET.GATEWAY, { sub: 'lldikti', role: 'pemerintah', aud: BANK_GATEWAY_AUDIENCE })
    grant(url.kip, SECRET.KIP, { sub: 'puslapdik', role: 'pemerintah', aud: KIP_AUDIENCE })

    // KSA: the earlier semester, then Siti's yudisium and the graduation semester, both checked by PDDikti
    const agree = async (semester: number) => {
      assert.equal((await http('POST', `${url.campusA}/reports`, { semester })).status, 201)
      assert.equal((await http('POST', `${attester}/process`)).status, 200)
      for (let i = 0; ; i++) {
        await http('POST', `${url.campusA}/reveal`)
        if ((await http('GET', `${url.campusA}/status/${semester}`)).body.status === 'SELARAS') break
        if (i > 100) throw new Error(`semester ${semester} tidak Terverifikasi`)
        await new Promise(r => setTimeout(r, 200))
      }
    }
    await agree(PREVIOUS_SEMESTER)
    assert.equal((await http('POST', `${url.campusA}/graduations`, { nim: SITI, semester: SEMESTER })).status, 201)
    await agree(SEMESTER)
    const issued = await http('POST', `${url.campusA}/diplomas`, { nim: SITI, holder: SITI_WALLET })
    assert.equal(issued.status, 201, JSON.stringify(issued.body))
    const anchored = await http('POST', `${anchoring}/anchor`, undefined, {
      token: serviceToken(SECRET.ANCHORING, { sub: 'pddikti', role: 'pemerintah', aud: ANCHORING_AUDIENCE }),
    })
    assert.equal(anchored.body.action, 'anchored', JSON.stringify(anchored.body))

    const dist = buildVerifier()
    writeVerifierConfig(
      dist,
      dep,
      pub,
      { consortium: consortium.rpcUrl, public: publicChain.rpcUrl },
      { [KSA]: { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' } },
    )
    verifier = await serveStatic(dist)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-laporan-untuk-e2e-0000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: `${PREVIOUS_SEMESTER},${SEMESTER}`,
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
      }),
      ATTESTER_URL: attester,
      ATTESTER_SECRET: SECRET.PDDIKTI,
      BANK_URL: url.bank,
      BANK_GATEWAY_URL: url.gateway,
      BANK_GATEWAY_SECRET: SECRET.GATEWAY,
      FUND_SERVICES: JSON.stringify({
        PUSLAPDIK: { url: url.kip, secret: SECRET.KIP, name: 'Puslapdik Kemdikti', agency: 'PUSLAPDIK' },
      }),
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

const sessions = new Map<string, Page>()
async function signIn(login: string): Promise<Page> {
  const open = sessions.get(login)
  if (open) return open
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  sessions.set(login, page)
  return page
}

async function submit(page: Page, form: string, want: 'ok' | 'error' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const msg = f.locator('[data-result]')
  await msg.waitFor({ timeout: 90_000 })
  const text = await msg.innerText()
  assert.equal(await msg.getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
  return text
}

/**
 * For a form that goes away once its action succeeds (the row moves on): click, then wait until the form is gone (ok)
 * or shows its message. Returns the message, or '' when the form went away.
 */
async function press(page: Page, form: string, want: 'ok' | 'error' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const end = Date.now() + 90_000
  for (;;) {
    if (!(await f.count())) {
      assert.equal(want, 'ok', `${form}: form went away, expected an error`)
      return ''
    }
    const msg = f.locator('[data-result]')
    if (await msg.count()) {
      const text = await msg.innerText()
      assert.equal(await msg.getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
      return text
    }
    if (Date.now() > end) throw new Error(`${form}: tidak selesai dalam 90 detik\n${portalLog().slice(-2000)}`)
    await page.waitForTimeout(250)
  }
}

const mediaBoxes = (pdf: string) =>
  [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => `${Math.round(Number(m[1]))}×${Math.round(Number(m[2]))}`)

test('printable diploma: PDF with the chosen courses, one clean printed page, QR link verifies; the campus opens the same view', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const siti = await signIn(SITI)
  await siti.goto(`${web}/mahasiswa/ijazah`)
  for (const course of ['IF1102', 'IF2202']) await siti.locator(`input[data-course="${course}"]`).check()
  const shared = (await siti.locator('[data-diploma-link]').getAttribute('href')) as string
  const sheet = siti.locator('[data-diploma-print]')
  await sheet.waitFor({ state: 'attached' })
  assert.equal(await sheet.getAttribute('data-link'), shared, 'the printed QR holds the link with the chosen courses')
  assert.equal(await sheet.getAttribute('data-pages'), '2', 'diploma + one transcript page')
  assert.ok(Number(await sheet.locator('[data-diploma-qr]').getAttribute('data-diploma-qr')) > 0, 'the sheet has a QR')
  const face = await sheet.locator('svg[data-diploma-face="ijazah"]').textContent()
  for (const want of [
    'DIPLOMA',
    'Kampus Simulasi A',
    'Siti Rahmawati',
    'Sarjana Komputer',
    'S1 Informatika',
    'Odd 2025/2026',
    '#1',
    'did:ethr:',
  ])
    assert.ok(face?.includes(want), `${want} on the diploma`)
  assert.deepEqual(await sheet.locator('[data-transcript-row]').evaluateAll(rows => rows.map(r => r.getAttribute('data-transcript-row'))), [
    'IF1102',
    'IF2202',
  ])

  // the PDF made in the browser: an A4 landscape diploma and an A4 portrait transcript
  const [download] = await Promise.all([siti.waitForEvent('download'), siti.locator('[data-diploma-export="pdf"]').click()])
  assert.equal(download.suggestedFilename(), 'Diploma-Siti-Rahmawati-1.pdf')
  const path = join(tmp, 'ijazah.pdf')
  await download.saveAs(path)
  const pdf = readFileSync(path).toString('latin1')
  assert.ok(pdf.startsWith('%PDF-'))
  assert.match(pdf, /\/Count 2/)
  assert.deepEqual(mediaBoxes(pdf), ['842×595', '595×842'])

  // printing without the transcript: exactly one A4 landscape page, the dashboard left out
  await siti.locator('[data-diploma-transcript]').uncheck()
  assert.equal(await sheet.getAttribute('data-pages'), '1')
  await siti.emulateMedia({ media: 'print' })
  assert.equal(await siti.locator('[data-diploma-cetak]').isVisible(), false)
  const printed = Buffer.from(await siti.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1')
  await siti.emulateMedia({ media: 'screen' })
  assert.deepEqual(mediaBoxes(printed), ['842×595'])

  // the QR's link verifies, with exactly the two chosen courses
  assert.deepEqual(
    decodeDiplomaPackage(shared)
      .disclosures.map(d => d.record.courseCode)
      .sort(),
    ['IF1102', 'IF2202'],
  )
  const check = await siti.context().newPage()
  await check.goto(shared)
  await check.locator('[data-phase="final"]').waitFor({ timeout: 60_000 })
  const text = await check.locator('main').innerText()
  assert.equal(await check.locator('[data-verdict]').first().getAttribute('data-verdict'), 'ok', text)
  assert.match(text, /This diploma is genuine and valid/)
  await check.close()

  // the campus opens the same printable view for its graduate
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/ijazah`)
  await admin.locator('[data-cetak-ijazah="1"]').click()
  await admin.waitForURL(`${web}/kampus/ijazah/1`)
  await admin.locator('[data-diploma-cetak] svg[data-diploma-face="ijazah"]').waitFor()
  assert.match((await admin.locator('[data-diploma-print]').getAttribute('data-link')) ?? '', /\/ijazah\/#/)
  // a student never reaches it
  await siti.goto(`${web}/kampus/ijazah/1`)
  assert.equal(new URL(siti.url()).pathname, '/beranda')
})

/** Pays through the bank's virtual account and waits until the gateway has the receipt on-chain. */
async function pay(nim: string): Promise<string> {
  const res = await fetch(`${url.bank}/va/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ program: KSA, nim, semester: SEMESTER, golongan: 3, amount: 4_800_000, feeType: 'UKT' }),
  })
  assert.equal(res.status < 300, true, await res.text())
  for (let i = 0; i < 150; i++) {
    await http('POST', `${url.gateway}/sync`)
    const rows = (await http('GET', `${url.gateway}/settlements?nim=${nim}`)).body as {
      kind: string
      receipt: string | null
      state: string
    }[]
    const done = rows.find(r => r.kind === 'PAYMENT' && r.receipt && r.state === 'settled')
    if (done) return done.receipt as string
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error(`pembayaran ${nim} tidak tercatat`)
}

test('exports: audit CSV keeps clean payers masked, status PDF is a paged A4 report, other personas get nothing', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  // the official UKT tariff, then two payments: Siti's is booked (clean), Ahmad's never is
  assert.equal(
    (await http('POST', `${url.campusA}/fees`, { academicYear: 2025, feeType: 'UKT', golongan: 3, amount: 4_800_000 })).status < 300,
    true,
  )
  const clean = await pay(SITI)
  const hidden = await pay(AHMAD)
  assert.equal((await http('POST', `${url.campusA}/payments/${clean}/book`)).status < 300, true)
  for (let i = 0; ; i++) {
    const audit = (await http('GET', `${url.gateway}/audit`)).body as { receipt: string; state: string; clean: boolean }[]
    if (audit.find(r => r.receipt === clean)?.clean && audit.find(r => r.receipt === hidden)?.state === 'TIDAK DICATAT KAMPUS') break
    if (i > 150) throw new Error(`audit belum siap: ${JSON.stringify(audit)}`)
    await new Promise(r => setTimeout(r, 200))
  }

  // the export form on the audit page: CSV of the UKT receipts
  const gov = await signIn('lldikti')
  await gov.goto(`${web}/pemerintah/pembayaran`)
  await gov.locator('[data-export="audit-pembayaran"] summary').click()
  await gov.locator('[data-export-form="audit-pembayaran"] select[name="jenis"]').selectOption('UKT')
  const [csvDownload] = await Promise.all([
    gov.waitForEvent('download'),
    gov.locator('[data-export-form="audit-pembayaran"] [data-export-format="csv"]').click(),
  ])
  assert.match(csvDownload.suggestedFilename(), /^payment-audit-\d{4}-\d{2}-\d{2}\.csv$/)
  const csvPath = join(tmp, 'audit.csv')
  await csvDownload.saveAs(csvPath)
  const csv = readFileSync(csvPath, 'utf8')
  assert.ok(
    csv.startsWith('﻿Payment time,Program,Student (NIM),Fee type,Semester,Payer,Amount (Rp),Status on the ELISE network,Findings'),
    csv.slice(0, 200),
  )
  const lines = csv.trim().split('\r\n')
  assert.equal(lines.length, 3, csv)
  const cleanLine = lines.find(l => l.includes(clean)) as string
  const hiddenLine = lines.find(l => l.includes(hidden)) as string
  assert.doesNotMatch(cleanLine, new RegExp(SITI), 'a clean payer stays masked in the export')
  assert.match(cleanLine, /2305••••02,Tuition \(UKT\),Odd 2025\/2026,hidden,4800000,Recorded by bank and campus,Clean/)
  assert.match(hiddenLine, new RegExp(`${AHMAD},Tuition \\(UKT\\),Odd 2025/2026,Student,4800000,Not booked by the campus,Not booked`))

  // the program status as a PDF report
  const res = await gov.request.get(`${web}/pemerintah/ekspor/status-prodi?format=pdf&semester=${SEMESTER}`)
  assert.equal(res.status(), 200)
  assert.equal(res.headers()['content-type'], 'application/pdf')
  assert.match(res.headers()['content-disposition'] ?? '', /attachment; filename="program-status-\d{4}-\d{2}-\d{2}\.pdf"/)
  const pdf = Buffer.from(await res.body()).toString('latin1')
  assert.ok(pdf.startsWith('%PDF-1.4'))
  const pages = Number(/\/Count (\d+)/.exec(pdf)?.[1])
  assert.ok(pages >= 1)
  for (const want of [
    '(Program status) Tj',
    '(Page 1 of',
    'Semester: Odd 2025/2026',
    'Kampus Simulasi A',
    '(Verified) Tj',
    'Read straight from the ELISE network',
  ])
    assert.ok(pdf.includes(want), `${want} in the PDF`)

  // the same exports with other sessions: nothing
  const admin = await signIn('admin.ksa')
  assert.equal((await admin.request.get(`${web}/pemerintah/ekspor/audit-pembayaran?format=csv`)).status(), 404)
  const book = await admin.request.get(`${web}/kampus/ekspor/buku-pembayaran?format=csv`)
  assert.equal(book.status(), 200)
  const bookCsv = await book.text()
  assert.match(bookCsv, new RegExp(`${AHMAD},Ahmad`), 'the campus sees its own students by name')
  const student = await signIn(DIMAS)
  for (const path of ['/pemerintah/ekspor/status-prodi?format=pdf', '/kampus/ekspor/keberatan?format=csv'])
    assert.equal((await student.request.get(`${web}${path}`)).status(), 404, path)
  const anon = await (browser as Browser).newContext()
  onCleanup(() => anon.close())
  assert.equal((await anon.request.get(`${web}/pemerintah/ekspor/audit-pembayaran?format=csv`)).status(), 404)
})

test('scholarship application: student applies → campus verifies → funder approves → authorization on EducationFund', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const fund = await http('POST', `${url.kip}/funds`, { code: 'KIP-KULIAH-2025', name: 'KIP Kuliah 2025' })
  assert.equal(fund.status, 201, JSON.stringify(fund.body))

  // Puslapdik opens an application window
  const gov = await signIn('puslapdik')
  await gov.goto(`${web}/pemerintah/beasiswa`)
  const opener = gov.locator('form[data-form="jendela-baru-puslapdik"]')
  await gov.locator('[data-section="jendela-pengajuan"] details summary').click()
  await opener.locator('select[name="semester"]').selectOption(String(SEMESTER))
  await opener.locator('input[name="title"]').fill('KIP Kuliah 2025 jalur pengajuan mandiri')
  await opener.locator('textarea[name="criteria"]').fill('Mahasiswa aktif dari keluarga kurang mampu, IPK minimal 2,75.')
  assert.match(await submit(gov, 'jendela-baru-puslapdik'), /is open/)

  // Dimas applies with a statement and a PDF; Siti (a graduate) applies too
  const doc = join(tmp, 'sktm.pdf')
  writeFileSync(doc, demoPdf('Surat keterangan tidak mampu', ['Nama: Dimas Pratama', 'Desa Simulasi']))
  const dimas = await signIn(DIMAS)
  await dimas.goto(`${web}/mahasiswa/beasiswa`)
  const apply = dimas.locator('form[data-form="ajukan-puslapdik-1"]')
  assert.match(await dimas.locator('[data-window="PUSLAPDIK#1"]').innerText(), /IPK minimal 2,75/)
  await apply.locator('textarea[name="statement"]').fill('Orang tua saya buruh harian dan saya membiayai kuliah sendiri.')
  await apply.locator('input[name="document"]').setInputFiles(doc)
  await press(dimas, 'ajukan-puslapdik-1')
  await dimas.reload()
  assert.equal(await dimas.locator('[data-application="PUSLAPDIK#1"] [data-application-status="DIAJUKAN"]').count(), 1)
  const siti = await signIn(SITI)
  await siti.goto(`${web}/mahasiswa/beasiswa`)
  await siti
    .locator('form[data-form="ajukan-puslapdik-1"] textarea[name="statement"]')
    .fill('Saya ingin melanjutkan studi dan butuh biaya hidup.')
  await press(siti, 'ajukan-puslapdik-1')

  // the campus: Dimas is active and in the newest verified report; Siti has graduated, so she is rejected with a reason
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/beasiswa`)
  assert.doesNotMatch(await admin.locator('main').innerText(), /buruh harian/, 'the campus does not read the statement')
  await press(admin, 'verifikasi-puslapdik-1')
  assert.match(await press(admin, 'verifikasi-puslapdik-2', 'error'), /lulus/)
  await admin.goto(`${web}/kampus/beasiswa`)
  const reject = admin.locator('form[data-form="tolak-kampus-puslapdik-2"]')
  await admin.locator('tr[data-row="PUSLAPDIK#2"] summary').click()
  await reject.locator('input[name="reason"]').fill('Sudah lulus pada yudisium Ganjil 2025/2026')
  await press(admin, 'tolak-kampus-puslapdik-2')
  await siti.reload()
  assert.match(await siti.locator('[data-application="PUSLAPDIK#2"]').innerText(), /Rejected by the campus: Sudah lulus/)

  // Puslapdik reads the document and approves; the funder's service checks again and authorizes
  await gov.goto(`${web}/pemerintah/beasiswa`)
  const row = gov.locator('[data-section="pengajuan-beasiswa"] tr[data-row="PUSLAPDIK#1"]')
  assert.equal(await row.locator('[data-application-status="DIVERIFIKASI_KAMPUS"]').count(), 1)
  assert.match(await row.innerText(), /Active in the verified report for Odd 2025\/2026/)
  const href = (await row.locator('[data-application-document="1"]').getAttribute('href')) as string
  const file = await gov.request.get(`${web}${href}`)
  assert.equal(file.status(), 200)
  assert.deepEqual(Buffer.from(await file.body()), readFileSync(doc))
  assert.equal((await dimas.request.get(`${web}${href}`)).status(), 404, 'only the funder’s officers through the portal')
  await press(gov, 'setujui-puslapdik-1')
  await gov.reload()
  assert.equal(await row.locator('[data-application-status="DISETUJUI"]').count(), 1)
  assert.equal(await row.locator('[data-fund-state="AUTHORIZED"]').count(), 1)

  // the authorization is the existing EducationFund one, in the window's batch, ready for "Pay out"
  const app = ((await http('GET', `${url.kip}/applications`)).body as { nim: string; status: string; batchId: number }[]).find(
    a => a.nim === DIMAS,
  ) as { status: string; batchId: number }
  assert.equal(app.status, 'DISETUJUI')
  const batch = (await http('GET', `${url.kip}/batches/${app.batchId}`)).body as { items: { nim: string; onChain: string }[] }
  assert.deepEqual(
    batch.items.map(i => `${i.nim}:${i.onChain}`),
    [`${DIMAS}:AUTHORIZED`],
  )
  await gov.goto(`${web}/pemerintah/beasiswa?pemberi=PUSLAPDIK&batch=${app.batchId}`)
  assert.equal(await gov.locator(`[data-section="batch"] form[data-form="cairkan"]`).count(), 1)
  await dimas.reload()
  assert.equal(await dimas.locator('[data-application="PUSLAPDIK#1"] [data-application-status="DISETUJUI"]').count(), 1)
  // and the funds export counts it
  const csv = await (await gov.request.get(`${web}/pemerintah/ekspor/beasiswa?format=csv`)).text()
  assert.match(csv.split('\r\n')[1] ?? '', /^KIP Kuliah 2025,Puslapdik Kemdikti,Odd 2025\/2026,1,1,1,0,1,0,0,0,0,0,950000,0$/)
})
