// Payments, refunds, scholarships and kwitansi in the portal, in a real browser against real services on a real chain.
// The portal holds no chain key: students sign in their own browser (the demo wallet), the bank gateway and the funder
// service relay those signatures, and the campus books with its own key through campus-adapter.
//
// A student pays UKT → the campus books it → the audit shows a clean row with the NIM masked; a payment the campus never
// books shows up in the audit and on the student's kwitansi as "belum dibukukan kampus"; a kwitansi verifies in the
// public verifier (awaiting the anchor until the consortium block holding it is anchored, then proven with eth_getProof
// against that anchored block) and a tampered one fails; a double charge is refunded and confirmed by a browser signature; a
// scholarship acknowledged with the committed amount is ACKNOWLEDGED, with a different amount DISPUTED.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as gatewayApp } from '@elise/bank-gateway'
import { createApp as campusApp } from '@elise/campus-adapter'
import { anchorRegistryAbi, type ConsortiumDeployment, connect, type PublicDeployment, send } from '@elise/chain'
import { decodeKwitansi, encodeKwitansi } from '@elise/credentials'
import { createApp as kipApp } from '@elise/kip-service'
import { createApp as bankApp } from '@elise/mock-bank'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, Page } from 'playwright-core'
import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  ATTESTER_AUDIENCE,
  BANK_GATEWAY_AUDIENCE,
  campusAudience,
  cleanup,
  deployConsortium,
  deployPublic,
  grant,
  http,
  KEYS,
  KSA,
  KSB,
  listen,
  onCleanup,
  startAnvil,
} from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { buildVerifier, launchBrowser, serveStatic, writeVerifierConfig } from '../src/verifier.ts'

const PW = {
  PDDIKTI: 'rahasia-pddikti',
  PUSLAPDIK: 'rahasia-puslapdik',
  PEMPROV: 'rahasia-pemprov',
  [KSA]: 'rahasia-ksa',
  [KSB]: 'rahasia-ksb',
}
const SECRET = {
  [KSA]: 'rahasia-portal-kampus-a-pembayaran-e2e-01',
  [KSB]: 'rahasia-portal-kampus-b-pembayaran-e2e-02',
  PDDIKTI: 'rahasia-portal-pddikti-pembayaran-e2e-03',
  GATEWAY: 'rahasia-portal-gateway-pembayaran-e2e-004',
  KIP: 'rahasia-portal-puslapdik-pembayaran-e2e-05',
  PEMPROV: 'rahasia-portal-pemprov-pembayaran-e2e-0006',
}
const CALLBACK = { [KSA]: 'rahasia-notifikasi-bank-kampus-a-e2e', [KSB]: 'rahasia-notifikasi-bank-kampus-b-e2e' }
const BANK_CLIENT = { gateway: 'kunci-bank-gateway-e2e', puslapdik: 'kunci-bank-puslapdik-e2e', pemprov: 'kunci-bank-pemprov-e2e' }
const DEMO_PASSWORD = 'sandi-demo-e2e-2026'
const SITI = '2305110002'
const AHMAD = '2305110001'
const DIMAS = '2305110003'

let browser: Browser | string
/** Records the consortium's latest block in AnchorRegistry (the public chain is the same anvil here), as the anchoring job would. */
let anchorNow: () => Promise<bigint> = async () => 0n
let web = ''
let portalLog: () => string = () => ''
const url = { campusA: '', gateway: '' }

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const chain = await startAnvil()
    const dep: ConsortiumDeployment = deployConsortium(chain.rpcUrl, chain.chainId) // Puslapdik (#7) is a FUNDER
    const tmp = mkdtempSync(join(tmpdir(), 'elise-portal-pay-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const rpc = { rpcUrl: chain.rpcUrl, chainId: chain.chainId, deployment: dep, rpcPollMs: 50 }

    const siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const campus = async (program: typeof KSA | typeof KSB, key: `0x${string}`, dir: string) => {
      const c = own(
        campusApp({
          ...rpc,
          campusKey: key,
          programCode: program,
          siakadUrl: siakad,
          feederUrl: feeder,
          feederPassword: PW[program],
          dataDir: join(tmp, dir),
          auth: { secret: SECRET[program] },
          bankCallbackSecret: CALLBACK[program],
          autoBook: false, // the campus admin books in the portal
        }),
      )
      c.poll(300)
      return listen(c.app)
    }
    url.campusA = await campus(KSA, KEYS.campusA, 'campus-a')
    const campusB = await campus(KSB, KEYS.campusB, 'campus-b')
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
    const bank = own(bankApp({ dbPath: join(tmp, 'bank.db'), clients: BANK_CLIENT }))
    const bankUrl = await listen(bank.app)
    url.gateway = await listen(
      own(
        gatewayApp({
          ...rpc,
          bankKey: KEYS.bank,
          bankUrl,
          bankApiKey: BANK_CLIENT.gateway,
          dataDir: join(tmp, 'gateway'),
          auth: { secret: SECRET.GATEWAY },
          campuses: { [KSA]: { url: url.campusA, secret: CALLBACK[KSA] }, [KSB]: { url: campusB, secret: CALLBACK[KSB] } },
        }),
      ).app,
    )
    bank.bank.setWebhook(`${url.gateway}/bank/events`)
    const kip = await listen(
      own(
        kipApp({
          ...rpc,
          funderKey: KEYS.puslapdik,
          feederUrl: feeder,
          feederUsername: 'PUSLAPDIK',
          feederPassword: PW.PUSLAPDIK,
          bankUrl,
          bankApiKey: BANK_CLIENT.puslapdik,
          dataDir: join(tmp, 'kip'),
          auth: { secret: SECRET.KIP },
        }),
      ).app,
    )
    const pemprovFund = await listen(
      own(
        kipApp({
          ...rpc,
          funderKey: KEYS.pemprov,
          feederUrl: feeder,
          feederUsername: 'PEMPROV',
          feederPassword: PW.PEMPROV,
          bankUrl,
          bankApiKey: BANK_CLIENT.pemprov,
          dataDir: join(tmp, 'pemprov'),
          auth: { secret: SECRET.PEMPROV },
        }),
      ).app,
    )
    grant(url.campusA, SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    grant(attester, SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    grant(url.gateway, SECRET.GATEWAY, { sub: 'lldikti', role: 'pemerintah', aud: BANK_GATEWAY_AUDIENCE })

    // KSA's semester is agreed, so its students can be scholarship recipients
    assert.equal((await http('POST', `${url.campusA}/reports`, { semester: SEMESTER })).status, 201)
    assert.equal((await http('POST', `${attester}/process`)).status, 200)
    assert.equal((await http('POST', `${url.campusA}/reveal`)).status, 200)
    assert.equal((await http('GET', `${url.campusA}/status/${SEMESTER}`)).body.status, 'SELARAS')

    // the verifier proves kwitansi storage against a block anchored in AnchorRegistry; the same anvil plays the public chain
    const dist = buildVerifier()
    const pub: PublicDeployment = deployPublic(chain.rpcUrl, chain.chainId)
    const conn = connect(chain.rpcUrl, chain.chainId)
    anchorNow = async () => {
      const block = await conn.client.getBlock()
      await send(conn, privateKeyToAccount(KEYS.anchorer as Hex), {
        address: pub.anchorRegistry,
        abi: anchorRegistryAbi,
        functionName: 'anchor',
        args: [block.number, block.hash],
      })
      return block.number
    }
    writeVerifierConfig(dist, dep, pub, { consortium: chain.rpcUrl, public: chain.rpcUrl })
    const verifier = await serveStatic(dist)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-pembayaran-e2e-000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: String(SEMESTER),
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
        [KSB]: { url: campusB, secret: SECRET[KSB], campus: 'Kampus Simulasi B', prodi: 'S1 Sistem Informasi' },
      }),
      ATTESTER_URL: attester,
      ATTESTER_SECRET: SECRET.PDDIKTI,
      BANK_URL: bankUrl,
      BANK_GATEWAY_URL: url.gateway,
      BANK_GATEWAY_SECRET: SECRET.GATEWAY,
      FUND_SERVICES: JSON.stringify({
        PUSLAPDIK: { url: kip, secret: SECRET.KIP, name: 'Puslapdik Kemdikti', agency: 'PUSLAPDIK' },
        PEMPROV: { url: pemprovFund, secret: SECRET.PEMPROV, name: 'Pemerintah Provinsi (simulasi)', agency: 'PEMPROV' },
      }),
      VERIFIER_URL: verifier,
      CONSORTIUM_RPC_URL: chain.rpcUrl,
      CONSORTIUM_CHAIN_ID: String(chain.chainId),
      CONSORTIUM_DEPLOYMENT: depFile,
    })
    web = portal.url
    portalLog = portal.log
  },
  { timeout: 600_000 },
)

after(cleanup)

const sessions = new Map<string, Page>()
/** A browser signed in as `login`; the same one again later, so a demo wallet kept in its storage stays. */
async function signIn(login: string): Promise<Page> {
  const open = sessions.get(login)
  if (open) return open
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 } })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  page.on('dialog', d => void d.accept())
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  sessions.set(login, page)
  return page
}

/** Submits a form and returns its result; `want` is the expected data-result (ok unless a disputed outcome is wanted). */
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
 * For a form that disappears once its action succeeds (a row's "Bukukan", a batch's "Otorisasi"): click, then wait until
 * the form is gone or shows an error.
 */
async function press(page: Page, form: string, want: 'ok' | 'any' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const end = Date.now() + 90_000
  for (;;) {
    if (!(await f.count())) return
    const msg = f.locator('[data-result]')
    if (await msg.count()) {
      const text = await msg.innerText()
      if (want === 'ok') assert.equal(await msg.getAttribute('data-result'), 'ok', `${form}: ${text}\n${portalLog().slice(-2000)}`)
      return text
    }
    if (Date.now() > end) throw new Error(`${form}: tidak selesai dalam 90 detik`)
    await page.waitForTimeout(250)
  }
}

/** The kinds of notice on the student's home page ("Perlu perhatian"), e.g. `tagihan`, `refund-menunggu`. */
async function notices(page: Page): Promise<string[]> {
  await page.goto(`${web}/beranda`)
  return page
    .locator('[data-section="perlu-perhatian"] li[data-notice]')
    .evaluateAll(els => els.map(e => e.getAttribute('data-notice') ?? ''))
}

async function until(page: Page, path: string, selector: string, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs
  for (;;) {
    await page.goto(`${web}${path}`)
    if (await page.locator(selector).count()) return
    if (Date.now() > end) throw new Error(`${selector} tidak muncul di ${path}:\n${await page.locator('main').innerText()}`)
    await page.waitForTimeout(500)
  }
}

/** The student's payments as the bank gateway lists them (newest first), to find a receipt. */
async function receiptsOf(nim: string): Promise<string[]> {
  const rows = (await http('GET', `${url.gateway}/settlements?nim=${nim}`)).body as { kind: string; receipt: string | null }[]
  return rows.filter(r => r.kind === 'PAYMENT' && r.receipt).map(r => r.receipt as string)
}

async function verifierOutcome(page: Page, link: string) {
  const check = await page.context().newPage()
  await check.goto(link)
  await check.locator('[data-phase="final"], [data-verdict="error"]').first().waitFor({ timeout: 60_000 })
  const out = {
    outcome: await check.locator('[data-phase="final"]').getAttribute('data-outcome'),
    provisional: await check.locator('[data-phase="final"]').getAttribute('data-provisional'),
    verdict: await check.locator('[data-verdict]').first().getAttribute('data-verdict'),
    text: await check.locator('main').innerText(),
  }
  await check.close()
  return out
}

test('student pays → campus books → clean audit; hidden payment and kwitansi in the verifier; refund confirmed by the browser wallet', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  // the campus publishes its official tariffs (UKT and a non-UKT fee) with its own key
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/pembayaran`)
  for (const [feeType, golongan, amount] of [
    ['UKT', '3', '4800000'],
    ['WISUDA', '0', '750000'],
  ] as const) {
    await admin.locator('#fee-type').selectOption(feeType)
    await admin.locator('#fee-golongan').fill(golongan)
    await admin.locator('#fee-amount').fill(amount)
    assert.match(await submit(admin, 'terbitkan-tarif'), /published on the ELISE network/)
    await admin.reload()
  }
  assert.equal(await admin.locator('table[data-table="tarif"] tbody tr').count(), 2)

  // Siti makes a demo wallet in her browser and registers it (a signature, no key leaves the browser)
  const siti = await signIn(SITI)
  await siti.goto(`${web}/mahasiswa/pembayaran`)
  await siti.locator('[data-wallet="create"]').click()
  const wallet = await siti.locator('[data-wallet-address]').getAttribute('data-wallet-address')
  assert.match(wallet ?? '', /^0x[0-9a-fA-F]{40}$/)
  await siti.locator('[data-wallet="register"]').click()
  await siti.locator('[data-wallet-state="registered"]').waitFor({ timeout: 30_000 })

  // her home page lists the unpaid UKT of the current semester, with a link to pay it
  assert.ok((await notices(siti)).includes('tagihan'))
  const bill = siti.locator('[data-section="perlu-perhatian"] li[data-notice="tagihan"]')
  assert.match(await bill.innerText(), /Tuition \(UKT\) for Odd 2025\/2026 is unpaid/)
  assert.equal(await bill.locator('a[href="/mahasiswa/pembayaran"]').count(), 1)

  // she pays UKT; the bank records it, the campus has not booked it yet
  await siti.goto(`${web}/mahasiswa/pembayaran`)
  await siti.locator('#bill').selectOption(`UKT:${SEMESTER}:3`)
  assert.match(await submit(siti, 'bayar-tagihan'), /The bank received Rp/)
  await until(siti, '/mahasiswa/pembayaran', '[data-ledger="TIDAK DICATAT KAMPUS"]')
  const [first] = await receiptsOf(SITI)
  assert.ok(first)
  assert.ok(!(await notices(siti)).includes('tagihan'), 'a paid bill is no longer listed')

  // the campus admin books it with the campus key
  await admin.goto(`${web}/kampus/pembayaran`)
  await press(admin, `bukukan-${first.slice(2, 10)}`)
  await until(admin, '/kampus/pembayaran', `tr[data-row="${first}"] [data-ledger="COCOK"]`)

  // the audit: clean, so the payer is masked
  const gov = await signIn('pddikti')
  await until(gov, '/pemerintah/pembayaran', `tr[data-row="${first}"] [data-ledger="COCOK"]`)
  const cleanRow = await gov.locator(`tr[data-row="${first}"]`).innerText()
  assert.doesNotMatch(cleanRow, new RegExp(SITI))
  assert.match(cleanRow, /2305••••02/)

  // Siti's kwitansi verifies in the public verifier; the same kwitansi with a changed amount does not
  await siti.goto(`${web}/mahasiswa/pembayaran/kwitansi/${first}`)
  const link = (await siti.locator('[data-kwitansi-link]').getAttribute('href')) as string
  assert.match(link, /\/kwitansi\/#/)
  await siti.locator('img[data-qr], [data-qr-error]').first().waitFor()
  // "Save as PDF" prints the sheet alone on one A4 page: no sidebar, no header, no trailing empty page
  const pdf = (await siti.pdf({ preferCSSPageSize: true })).toString('latin1')
  assert.equal(pdf.match(/\/Type\s*\/Page[^s]/g)?.length, 1)
  await siti.emulateMedia({ media: 'print' })
  const shell = await siti.evaluate(() => {
    const area = document.querySelector('[data-print-area]') as HTMLElement
    const visible = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel)).some(e => e.getClientRects().length > 0)
    return {
      sidebar: visible('[data-slot="sidebar"]'),
      header: visible('header:not([data-print-area] header)'),
      left: area.getBoundingClientRect().left,
    }
  })
  await siti.emulateMedia({ media: null })
  assert.deepEqual([shell.sidebar, shell.header, shell.left < 4], [false, false, true])
  // no block holding the payment is anchored yet: verified on the ELISE network, awaiting the anchor
  let v = await verifierOutcome(siti, link)
  assert.equal(v.outcome, 'valid', v.text)
  assert.equal(v.provisional, 'true', v.text)
  assert.equal(v.verdict, 'warn', v.text)
  assert.match(v.text, /Verified — awaiting anchor/)
  assert.match(v.text, /How this was checked[\s\S]*Not anchored on the public chain yet/)
  // anchored: proven at that block, green
  const anchoredAt = await anchorNow()
  v = await verifierOutcome(siti, link)
  assert.equal(v.provisional, 'false', v.text)
  assert.equal(v.verdict, 'ok', v.text)
  assert.match(v.text, /This receipt is valid/)
  assert.match(v.text, new RegExp(`State proof \\(eth_getProof\\) at consortium block #${anchoredAt}`))
  assert.match(v.text, /Seal check not applicable \(development chain\)/)
  const pkg = decodeKwitansi(link)
  assert.equal(pkg.kind, 'pembayaran')
  const tampered = pkg.kind === 'pembayaran' ? { ...pkg, payment: { ...pkg.payment, amount: 2_400_000 } } : pkg
  v = await verifierOutcome(siti, `${link.split('#')[0]}#${encodeKwitansi(tampered)}`)
  assert.equal(v.outcome, 'unknown', v.text)
  assert.equal(v.verdict, 'fail')

  // a payment the campus never books: visible in the audit with the NIM, and "belum dibukukan" on the kwitansi
  const ahmad = await signIn(AHMAD)
  await ahmad.goto(`${web}/mahasiswa/pembayaran`)
  await ahmad.locator('#bill').selectOption(`UKT:${SEMESTER}:3`)
  await submit(ahmad, 'bayar-tagihan')
  await until(ahmad, '/mahasiswa/pembayaran', '[data-ledger="TIDAK DICATAT KAMPUS"]')
  const [hidden] = await receiptsOf(AHMAD)
  assert.ok(hidden)
  await until(gov, '/pemerintah/pembayaran', `tr[data-row="${hidden}"] [data-ledger="TIDAK DICATAT KAMPUS"]`)
  assert.equal(await gov.locator(`tr[data-row="${hidden}"] [data-nim="${AHMAD}"]`).count(), 1)
  await ahmad.goto(`${web}/mahasiswa/pembayaran/kwitansi/${hidden}`)
  assert.match(await ahmad.locator('[data-print-area]').innerText(), /Not booked by the campus yet/)
  v = await verifierOutcome(ahmad, (await ahmad.locator('[data-kwitansi-link]').getAttribute('href')) as string)
  assert.equal(v.outcome, 'unbooked', v.text)
  assert.match(v.text, /not booked by the campus/i)

  // Siti pays the same UKT again → double charge → the campus refunds it to her registered wallet
  await siti.goto(`${web}/mahasiswa/pembayaran`)
  await siti.locator('#bill').selectOption(`UKT:${SEMESTER}:3`)
  await submit(siti, 'bayar-tagihan')
  let second = ''
  for (let i = 0; i < 60 && !second; i++) {
    second = (await receiptsOf(SITI)).find(r => r !== first) ?? ''
    if (!second) await siti.waitForTimeout(500)
  }
  await until(admin, '/kampus/pembayaran', `form[data-form="refund-${second.slice(2, 10)}"]`)
  await press(admin, `refund-${second.slice(2, 10)}`)

  // she signs the amount that arrived in her browser wallet; the gateway relays it → REFUND_CONFIRMED
  await until(siti, '/mahasiswa/pembayaran', `[data-section="refund"][data-receipt="${second}"]`)
  assert.ok((await notices(siti)).includes('refund-menunggu'), 'the refund waiting for her signature is on her home page')
  await siti.goto(`${web}/mahasiswa/pembayaran`)
  await press(siti, `konfirmasi-refund-${second.slice(2, 10)}`)
  await until(siti, '/mahasiswa/pembayaran', `[data-section="refund"][data-receipt="${second}"] [data-outcome="REFUND_CONFIRMED"]`)
  await until(siti, '/mahasiswa/pembayaran', `[data-kwitansi-refund="${second}"]`)
  assert.ok(!(await notices(siti)).includes('refund-menunggu'))
  await siti.goto(`${web}/mahasiswa/pembayaran/kwitansi/${second}?jenis=refund`)
  await anchorNow()
  v = await verifierOutcome(siti, (await siti.locator('[data-kwitansi-link]').getAttribute('href')) as string)
  assert.equal(v.outcome, 'valid', v.text)
  assert.equal(v.provisional, 'false', v.text)
  await until(gov, '/pemerintah/pembayaran', `tr[data-row="${second}"] [data-refund="REFUND_CONFIRMED"]`)

  // one definition per finding: the refunded double charge counts as a double charge (both receipts) and as a refund,
  // the same on the campus book and in the audit, on the stat cards and on the filter chips
  const stat = async (p: Page, key: string) => (await p.locator(`[data-count="${key}"]`).innerText()).match(/\n(\d+)\n/)?.[1]
  const chip = (p: Page, facet: string, option: string) =>
    p.locator(`[data-facet="${facet}"][data-option="${option}"] [data-chip-count]`).first().innerText()
  assert.equal(await stat(gov, 'bayar-ganda'), '2')
  assert.equal(await chip(gov, 'finding', 'BAYAR_GANDA'), '2')
  assert.equal(await stat(gov, 'refund'), '1')
  assert.equal(await chip(gov, 'finding', 'REFUND'), '1')
  await admin.goto(`${web}/kampus/pembayaran`)
  assert.equal(await stat(admin, 'bayar-ganda'), '2')
  assert.equal(await chip(admin, 'finding', 'BAYAR_GANDA'), '2')
  // the campus opens the kwitansi of its own program's payment and of the refund
  assert.equal(await admin.locator(`[data-kwitansi-refund="${second}"]`).count(), 1)
  await admin.locator(`[data-kwitansi-for="${first}"]`).click()
  await admin.locator('[data-print-area]').waitFor()
  assert.match(await admin.locator('[data-print-area]').innerText(), /Payment receipt/)
})

test('scholarship: Puslapdik checks, authorizes and pays; matching acknowledgement → ACKNOWLEDGED, different → DISPUTED', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  // Dimas uses the demo dev key of his account (the wallet already registered on it)
  const dimas = await signIn(DIMAS)
  await dimas.goto(`${web}/mahasiswa/beasiswa`)
  await dimas.locator('[data-wallet="import-dev"]').first().click()
  await dimas.locator('[data-wallet-state="registered"]').waitFor()

  const pus = await signIn('puslapdik')
  await pus.goto(`${web}/pemerintah/beasiswa`)
  await pus.locator('form[data-form="dana-baru-puslapdik"]').locator('xpath=..').locator('summary').click()
  await pus.locator('#code-PUSLAPDIK').fill('KIP-KULIAH-2025')
  await pus.locator('#name-PUSLAPDIK').fill('KIP Kuliah 2025')
  assert.match(await submit(pus, 'dana-baru-puslapdik'), /recorded on the ELISE network/)
  await pus.reload()
  await pus.locator('#nims-PUSLAPDIK').fill(`${SITI}\n${DIMAS}\n2399999999`)
  assert.match(await submit(pus, 'batch-baru-puslapdik'), /2 passed, 1 on hold/)
  await pus.reload()
  await press(pus, 'otorisasi')
  await until(pus, '/pemerintah/beasiswa', `[data-section="batch"] tr[data-row="${SITI}"] [data-fund-state="AUTHORIZED"]`)
  await press(pus, 'cairkan')
  await until(pus, '/pemerintah/beasiswa', `[data-section="batch"] tr[data-row="${SITI}"] [data-fund-state="SETTLED"]`)

  // Siti confirms the committed amount → ACKNOWLEDGED, and her proof of receipt verifies
  const siti = await signIn(SITI)
  assert.ok((await notices(siti)).includes('dana-menunggu'), 'the paid scholarship waiting for her confirmation is on her home page')
  assert.equal(
    await siti.locator('[data-section="perlu-perhatian"] li[data-notice="dana-menunggu"] a[href="/mahasiswa/beasiswa"]').count(),
    1,
  )
  await siti.goto(`${web}/mahasiswa/beasiswa`)
  await press(siti, `konfirmasi-dana-${SEMESTER}`)
  await until(siti, '/mahasiswa/beasiswa', '[data-outcome="ACKNOWLEDGED"]')
  await siti.locator('[data-fund-proof]').click()
  await siti.locator('[data-print-area]').waitFor()
  await anchorNow()
  const v = await verifierOutcome(siti, (await siti.locator('[data-kwitansi-link]').getAttribute('href')) as string)
  assert.equal(v.outcome, 'valid', v.text)
  assert.equal(v.provisional, 'false', v.text)
  assert.match(v.text, /This proof of aid received is valid/)

  // Dimas says less arrived → DISPUTED, shown to him and to Puslapdik
  await dimas.goto(`${web}/mahasiswa/beasiswa`)
  await dimas.locator(`#konfirmasi-dana-${SEMESTER}-amount`).fill('750000')
  await dimas.locator('[data-differs]').waitFor()
  await press(dimas, `konfirmasi-dana-${SEMESTER}`, 'any')
  await until(dimas, '/mahasiswa/beasiswa', '[data-outcome="DISPUTED"]')
  await until(pus, '/pemerintah/beasiswa', `[data-section="batch"] tr[data-row="${DIMAS}"] [data-fund-state="DISPUTED"]`)
  assert.equal(await pus.locator(`[data-section="batch"] tr[data-row="${SITI}"] [data-fund-state="ACKNOWLEDGED"]`).count(), 1)

  // home pages: Siti's confirmed scholarship is no longer listed; Dimas sees his "Received short" with what to do next
  assert.ok(!(await notices(siti)).includes('dana-menunggu'))
  assert.ok((await notices(dimas)).includes('dana-kurang'))
  assert.match(
    await dimas.locator('[data-section="perlu-perhatian"] li[data-notice="dana-kurang"]').innerText(),
    /received short[\s\S]*Keep your bank statement/,
  )
})

test('scholarship: the provincial funder runs its own fund and only reads Puslapdik’s', { timeout: 600_000 }, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const pemprov = await signIn('pemprov')
  await pemprov.goto(`${web}/pemerintah/beasiswa`)
  // its own forms only: none for Puslapdik
  assert.equal(await pemprov.locator('form[data-form="dana-baru-pemprov"]').count(), 1)
  assert.equal(await pemprov.locator('form[data-form="dana-baru-puslapdik"], form[data-form="batch-baru-puslapdik"]').count(), 0)
  await pemprov.locator('form[data-form="dana-baru-pemprov"]').locator('xpath=..').locator('summary').click()
  await pemprov.locator('#code-PEMPROV').fill('BEASISWA-PEMPROV-2025')
  await pemprov.locator('#name-PEMPROV').fill('Beasiswa Pemprov 2025')
  assert.match(await submit(pemprov, 'dana-baru-pemprov'), /recorded on the ELISE network under Pemerintah Provinsi/)
  await pemprov.reload()
  await pemprov.locator('#nims-PEMPROV').fill(SITI)
  assert.match(await submit(pemprov, 'batch-baru-pemprov'), /1 passed, 0 on hold/)
  await pemprov.reload()
  await press(pemprov, 'otorisasi')
  await until(pemprov, '/pemerintah/beasiswa', `[data-section="batch"] tr[data-row="${SITI}"] [data-fund-state="AUTHORIZED"]`)
  await press(pemprov, 'cairkan')
  await until(pemprov, '/pemerintah/beasiswa', `[data-section="batch"] tr[data-row="${SITI}"] [data-fund-state="SETTLED"]`)

  // Puslapdik's batch: readable, no buttons for Pemprov; and Puslapdik has none for Pemprov's
  await pemprov.goto(`${web}/pemerintah/beasiswa?pemberi=PUSLAPDIK&batch=1`)
  await pemprov.locator(`[data-section="batch"] tr[data-row="${SITI}"]`).waitFor()
  assert.equal(await pemprov.locator('form[data-form="otorisasi"], form[data-form="cairkan"]').count(), 0)
  const pus = await signIn('puslapdik')
  await pus.goto(`${web}/pemerintah/beasiswa`)
  assert.equal(await pus.locator('form[data-form="dana-baru-pemprov"], form[data-form="batch-baru-pemprov"]').count(), 0)

  // Siti's home page now asks her to confirm the provincial scholarship
  const siti = await signIn(SITI)
  assert.ok((await notices(siti)).includes('dana-menunggu'))
  assert.match(await siti.locator('[data-section="perlu-perhatian"] li[data-notice="dana-menunggu"]').innerText(), /Beasiswa Pemprov 2025/)
})
