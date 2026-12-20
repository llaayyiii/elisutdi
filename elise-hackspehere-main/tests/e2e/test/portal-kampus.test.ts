// Campus administration in a real browser against real services on a real chain:
// 1. CSV grade import: a file with bad rows (another program's NIM, a letter that doesn't match the score, a duplicate)
//    is shown row by row and refused; a valid file is checked, saved to SIAKAD, and the next reports carry it (a new
//    semester's grade, and a changed grade in a reported semester as a revision).
// 2. Staff accounts: the KSA admin adds a lecturer, who sets a password through the one-time link and reads the campus
//    pages without any write form; deactivation ends the session and blocks sign-in; a reset voids the old password.
// 3. Onboarding: the superadmin proposes "Daftarkan prodi baru" from the template, creates the program's first admin
//    account, and after the timelock (anvil time moved forward) executes it: the program is registered on-chain.
// 4. KTM pas foto: a student crops and uploads a photo, the admin rejects one with a reason and approves the next, the
//    card issued afterwards carries the photo's SHA-256, a renewal after a newer approval replaces the card, and the
//    photo is served only to the student and the campus.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as campusApp } from '@elise/campus-adapter'
import { academicAnchorAbi, type ConsortiumDeployment, connect, programIdOf } from '@elise/chain'
import { createApp as governanceApp } from '@elise/governance'
import { COUNCIL_DELAY_SEC, rpc, superadminKey } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, Page } from 'playwright-core'
import { getAddress } from 'viem'
import {
  ATTESTER_AUDIENCE,
  addr,
  campusAudience,
  cleanup,
  deployConsortium,
  http,
  KEYS,
  KSA,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { launchBrowser } from '../src/verifier.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa' }
const SECRET = {
  [KSA]: 'rahasia-portal-kampus-a-pengelolaan-e2e-001',
  PDDIKTI: 'rahasia-portal-pddikti-pengelolaan-e2e-0002',
  GOV: 'rahasia-portal-tata-kelola-pengelolaan-e2e-03',
}
const IMPORT_TOKEN = 'token-impor-siakad-ksa-untuk-e2e-0000000001'
const FILES_KEY = 'kunci-berkas-kampus-a-untuk-e2e-pengelolaan-0001'
const DEMO_PASSWORD = 'sandi-demo-e2e-pengelolaan-2026'
const NEXT = 20252
const KSC = 'KSC/S1-STATISTIKA'
const KSC_KEY = getAddress('0x00000000000000000000000000000000000c5c01')
const DIMAS = '2305110003'

let browser: Browser | string
let web = ''
let portalLog: () => string = () => ''
let tmp = ''
let dep: ConsortiumDeployment
let rpcUrl = ''
let chainId = 0
const url = { campusA: '', attester: '', siakad: '' }
const adminToken = () => serviceToken(SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })

async function agree(semester: number) {
  const gov = serviceToken(SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
  assert.equal((await http('POST', `${url.attester}/process`, undefined, { token: gov })).status, 200)
  for (let i = 0; ; i++) {
    const s = await http('GET', `${url.campusA}/status/${semester}`, undefined, { token: adminToken() })
    if (s.body.status === 'SELARAS') return s.body
    if (i > 150) throw new Error(`status ${JSON.stringify(s.body)}`)
    await new Promise(r => setTimeout(r, 200))
  }
}

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    rpcUrl = consortium.rpcUrl
    chainId = consortium.chainId
    dep = deployConsortium(rpcUrl, chainId)
    await rpc(rpcUrl, 'anvil_setBalance', [addr(superadminKey()), '0x56bc75e2d63100000'])

    tmp = mkdtempSync(join(tmpdir(), 'elise-kampus-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db'), importTokens: { [KSA]: IMPORT_TOKEN } })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const chain = { rpcUrl, chainId, deployment: dep, rpcPollMs: 50 }
    const campus = own(
      campusApp({
        ...chain,
        campusKey: KEYS.campusA,
        programCode: KSA,
        siakadUrl: url.siakad,
        siakadImportToken: IMPORT_TOKEN,
        feederUrl: feeder,
        feederPassword: PW[KSA],
        dataDir: join(tmp, 'campus-a'),
        filesKey: FILES_KEY,
        campusName: 'Kampus Simulasi A',
        auth: { secret: SECRET[KSA] },
      }),
    )
    campus.poll(300)
    url.campusA = await listen(campus.app)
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
    const governance = await listen(
      own(
        governanceApp({
          superadminKey: superadminKey(),
          ...chain,
          dataDir: join(tmp, 'governance'),
          auth: { secret: SECRET.GOV },
        }),
      ).app,
    )

    // the semester behind KTMs and the import's revision: KSA reports 20251 and PDDikti agrees
    const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: adminToken() })
    assert.equal(rep.status, 201, JSON.stringify(rep.body))
    await agree(SEMESTER)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-pengelolaan-e2e-0000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: `${SEMESTER},${NEXT}`,
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
      }),
      ATTESTER_URL: url.attester,
      ATTESTER_SECRET: SECRET.PDDIKTI,
      GOVERNANCE_URL: governance,
      GOVERNANCE_SECRET: SECRET.GOV,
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
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  return page
}

async function signIn(login: string, password = DEMO_PASSWORD): Promise<Page> {
  const page = await newPage()
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(password)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  return page
}

/** Clicks a form's submit and waits for its message (or for the form to go away when `want` is ok). */
async function press(page: Page, form: string, want: 'ok' | 'error' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`).first()
  // a message left from an earlier submit of the same form is not this submit's answer
  const earlier = f.locator('[data-result]')
  const before = (await earlier.count()) ? await earlier.first().innerText() : null
  await f.locator('button[type="submit"]').click()
  const end = Date.now() + 90_000
  for (;;) {
    // the action changed what the page offers (e.g. the row's buttons): the form is gone
    if (!(await page.locator(`form[data-form="${form}"]`).count())) {
      assert.equal(want, 'ok', `${form} hilang, padahal diharapkan galat`)
      return ''
    }
    const msg = f.locator('[data-result]')
    if ((await msg.count()) && (await msg.first().innerText()) !== before) {
      const text = await msg.first().innerText()
      assert.equal(await msg.first().getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
      return text
    }
    if (Date.now() > end) throw new Error(`${form}: tidak selesai dalam 90 detik`)
    await page.waitForTimeout(250)
  }
}

const csvFile = (name: string, lines: string[]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(`${lines.join('\n')}\n`) })
const HEADER = 'nim,kode_mk,nama_mk,sks,nilai_huruf,skor,semester'

test('CSV import: bad rows refused with reasons; a valid file lands in SIAKAD and in the next reports', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/nilai`)

  // the template
  const template = await admin.request.get(`${web}/kampus/nilai/templat`)
  assert.equal(template.status(), 200)
  assert.ok((await template.text()).includes(HEADER))

  // a file with problems: nothing is saved, every bad row says why
  await admin
    .locator('#import-file')
    .setInputFiles(
      csvFile('salah.csv', [
        HEADER,
        `2305110002,IF3301,Kecerdasan Buatan,3,A-,82,${NEXT}`,
        `2307120001,IF3301,Kecerdasan Buatan,3,A,90,${NEXT}`,
        `2305110003,IF3301,Kecerdasan Buatan,3,A,70,${NEXT}`,
        `2305110002,IF3301,Kecerdasan Buatan,3,A-,82,${NEXT}`,
        `2305110003,IF3302,=HYPERLINK("http://contoh.example"),3,B,70,${NEXT}`,
      ]),
    )
  assert.match(await press(admin, 'impor-periksa', 'error'), /4 of 5 rows were rejected/)
  const preview = admin.locator('[data-preview]')
  assert.equal(await preview.getAttribute('data-ready'), 'tidak')
  assert.equal(await admin.locator('form[data-form="impor-simpan"]').count(), 0, 'no save button while rows are refused')
  const rowText = async (line: number) => admin.locator(`table[data-table="impor"] tr[data-row="${line}"]`).innerText()
  assert.match(await rowText(3), /bukan mahasiswa prodi ini/)
  assert.match(await rowText(4), /tidak sesuai skor 70/)
  assert.match(await rowText(5), /Ganda dengan baris 2/)
  assert.match(await rowText(6), /rumus spreadsheet/)
  // shown as text, never as markup or a formula
  assert.ok((await rowText(6)).includes('=HYPERLINK("http://contoh.example")'))
  assert.equal(await admin.locator('table[data-table="impor"] a[href^="http://contoh"]').count(), 0)
  const untouched = await http('GET', `${url.siakad}/grades?program=${encodeURIComponent(KSA)}&semester=${NEXT}`)
  assert.equal(untouched.body.grades.length, 0)

  // a valid file: one grade in a new semester, one changed grade in the agreed (reported) semester
  await admin
    .locator('#import-file')
    .setInputFiles(
      csvFile('nilai.csv', [
        HEADER,
        `2305110002,IF3301,Kecerdasan Buatan,3,A-,"82,5",${NEXT}`,
        `2305110003,IF2202,Basis Data,3,B,71,${SEMESTER}`,
        `2305110002,IF2201,Struktur Data,3,B+,76,${SEMESTER}`,
      ]),
    )
  assert.match(await press(admin, 'impor-periksa'), /All 3 rows are valid: 1 new, 1 changed, 1 unchanged/)
  assert.equal(await preview.getAttribute('data-ready'), 'ya')
  assert.equal(await admin.locator('table[data-table="impor"] tr[data-row="3"] [data-action]').getAttribute('data-action'), 'ubah')
  assert.match(await rowText(3), /report correction/)
  await admin.locator('form[data-form="impor-simpan"] button[type="submit"]').click()
  const saved = admin.locator('[data-import-result] [data-result]')
  await saved.waitFor({ timeout: 90_000 })
  assert.equal(await saved.getAttribute('data-result'), 'ok', `${await saved.innerText()}\n${portalLog().slice(-2000)}`)
  assert.match(await saved.innerText(), /1 new, 1 changed, 1 unchanged[\s\S]*corrected report/)
  assert.equal(await admin.locator('form[data-form="impor-simpan"]').count(), 0, 'the saved file’s preview is gone')

  await admin.goto(`${web}/kampus/nilai?semester=${NEXT}`)
  assert.match(await admin.locator('table[data-table="nilai"]').innerText(), /Siti Rahmawati[\s\S]*IF3301[\s\S]*A-/)
  assert.match(await admin.locator('table[data-table="riwayat-impor"]').innerText(), /admin\.ksa[\s\S]*1 new, 1 changed, 1 unchanged/)

  // the reports read it like any SIAKAD grade: the new semester has exactly that record; the agreed one is a revision
  const changes = await http('GET', `${url.campusA}/reports/changes?semester=${SEMESTER}`, undefined, { token: adminToken() })
  assert.deepEqual(
    changes.body.changes.map((c: any) => [c.nim, c.courseCode, c.before.letter, c.after.letter]),
    [['2305110003', 'IF2202', 'C', 'B']],
  )
  const fresh = await http('POST', `${url.campusA}/reports`, { semester: NEXT }, { token: adminToken() })
  assert.equal(fresh.status, 201, JSON.stringify(fresh.body))
  assert.equal(fresh.body.recordCount, 1)
  assert.equal(fresh.body.count, 3, 'the leaves also hold her KTM and scholarship records')
  assert.equal(fresh.body.revision, false)
  const noReason = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: adminToken() })
  assert.equal(noReason.status, 400, 'a changed grade in a reported semester is a revision: a reason is required')
  const revision = await http(
    'POST',
    `${url.campusA}/reports`,
    { semester: SEMESTER, reason: 'Impor nilai UAS susulan IF2202 (CSV)' },
    { token: adminToken() },
  )
  assert.equal(revision.status, 201, JSON.stringify(revision.body))
  assert.equal(revision.body.revision, true)
  await agree(SEMESTER)
})

test('staff accounts: the admin adds a lecturer who reads only; deactivate ends the session; reset voids the old password', {
  timeout: 300_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/pengguna`)
  await admin.locator('#staff-name').fill('Budi Santoso')
  await admin.locator('#staff-login').fill('dosen.budi')
  await admin.locator('#staff-role').selectOption('dosen')
  assert.match(await press(admin, 'tambah-pengguna'), /Account dosen\.budi \(lecturer, read only\) created/)
  const link = (await admin.locator('[data-one-time-link]').getAttribute('data-one-time-link')) as string
  assert.ok(link.startsWith(`${web}/atur-sandi#`), link)
  await admin.reload()
  const row = admin.locator('table[data-table="pengguna"] [data-login="dosen.budi"]').locator('xpath=ancestor::tr')
  assert.equal(await row.locator('[data-state]').getAttribute('data-state'), 'menunggu')
  // the admin's own row has no buttons; a dosen of KSA never sees this page
  assert.equal(
    await admin.locator('table[data-table="pengguna"] [data-login="admin.ksa"]').locator('xpath=ancestor::tr').locator('form').count(),
    0,
  )

  // the lecturer sets a password through the link (once), lands home, reads grades without any write form
  const budi = await newPage()
  await budi.goto(link)
  await budi.locator('[data-link="valid"]').waitFor()
  assert.match(await budi.locator('main').innerText(), /Budi Santoso[\s\S]*dosen\.budi/)
  await budi.locator('#password').fill('sandi-budi-yang-panjang')
  await budi.locator('#again').fill('sandi-budi-yang-panjang')
  await budi.locator('form[data-form="atur-sandi"] button[type="submit"]').click()
  await budi.waitForURL(`${web}/beranda`)
  await budi.goto(`${web}/kampus/nilai`)
  await budi.locator('table[data-table="nilai"]').waitFor()
  assert.equal(await budi.locator('[data-import]').count(), 0, 'no import for a lecturer')
  await budi.goto(`${web}/kampus/pengguna`)
  await budi.waitForURL(`${web}/beranda`)
  const again = await newPage()
  await again.goto(link)
  await again.locator('[data-link="invalid"]').waitFor()

  // deactivated: the open session ends, signing in says why
  await admin.reload()
  await press(admin, 'nonaktifkan-dosen.budi')
  await budi.goto(`${web}/kampus/nilai`)
  await budi.waitForURL(`${web}/masuk`)
  const blocked = await newPage()
  await blocked.goto(`${web}/masuk`)
  await blocked.locator('#login').fill('dosen.budi')
  await blocked.locator('#password').fill('sandi-budi-yang-panjang')
  await blocked.locator('form[data-form="masuk"] button[type="submit"]').click()
  await blocked.getByText('This account has been deactivated').waitFor()

  // back on, then reset: the old password stops working, the new link sets a new one
  await admin.reload()
  await press(admin, 'aktifkan-dosen.budi')
  await admin.reload()
  const reset = admin.locator('form[data-form="reset-dosen.budi"]')
  await reset.locator('xpath=ancestor::details').locator('summary').click()
  await press(admin, 'reset-dosen.budi')
  const resetLink = (await reset.locator('[data-one-time-link]').getAttribute('data-one-time-link')) as string
  await blocked.goto(`${web}/masuk`)
  await blocked.locator('#login').fill('dosen.budi')
  await blocked.locator('#password').fill('sandi-budi-yang-panjang')
  await blocked.locator('form[data-form="masuk"] button[type="submit"]').click()
  await blocked.getByText('Wrong username or password').waitFor()
  await blocked.goto(resetLink)
  await blocked.locator('#password').fill('sandi-budi-yang-baru-1')
  await blocked.locator('#again').fill('sandi-budi-yang-baru-1')
  await blocked.locator('form[data-form="atur-sandi"] button[type="submit"]').click()
  await blocked.waitForURL(`${web}/beranda`)

  // another program's admin doesn't see KSA's staff
  const ksb = await signIn('admin.ksb')
  await ksb.goto(`${web}/kampus/pengguna`)
  assert.equal(await ksb.locator('[data-login="dosen.budi"]').count(), 0)
})

test('onboarding: the superadmin proposes a new program, creates its admin account, executes after the timelock', {
  timeout: 300_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const sa = await signIn('superadmin')
  await sa.goto(`${web}/pemerintah/prodi`)
  await sa.locator('a[href="/pemerintah/tata-kelola?templat=registerProgram"]').click()
  await sa.waitForURL(/templat=registerProgram/)
  assert.equal(await sa.locator('#template').inputValue(), 'registerProgram')
  await sa.locator('#newProgram').fill('ksc/s1-statistika')
  await sa.locator('#account').fill(KSC_KEY)
  await sa.locator('#reason').fill('Kampus Simulasi C membuka prodi S1 Statistika (izin operasional 2026-077, simulasi).')
  assert.match(await press(sa, 'usulan'), /Proposal #0 is recorded/)

  const { client } = connect(rpcUrl, chainId)
  const issuer = () =>
    client.readContract({ address: dep.anchor, abi: academicAnchorAbi, functionName: 'programIssuer', args: [programIdOf(KSC)] })
  assert.equal(await issuer(), '0x0000000000000000000000000000000000000000', 'not registered during the timelock')

  // the onboarding page names the proposed program from the published code; its first admin account
  await sa.goto(`${web}/pemerintah/prodi`)
  const ksc = sa.locator(`table[data-table="prodi"] [data-program="${KSC}"]`).locator('xpath=ancestor::tr')
  assert.equal(await ksc.locator('[data-chain]').getAttribute('data-chain'), 'diusulkan')
  await sa.locator('#onboard-program').selectOption(KSC)
  await sa.locator('#onboard-name').fill('Admin Prodi Statistika')
  await sa.locator('#onboard-login').fill('admin.ksc')
  assert.match(await press(sa, 'admin-kampus'), /Admin account admin\.ksc for KSC\/S1-STATISTIKA created/)
  assert.ok(((await sa.locator('[data-one-time-link]').getAttribute('data-one-time-link')) ?? '').includes('/atur-sandi#'))

  // the timelock passes, the superadmin executes: registered with the campus's key
  await rpc(rpcUrl, 'evm_increaseTime', [COUNCIL_DELAY_SEC + 1])
  await rpc(rpcUrl, 'evm_mine')
  await sa.goto(`${web}/pemerintah/tata-kelola`)
  assert.match(await sa.locator('[data-proposal="0"] [data-summary]').innerText(), new RegExp(`Register new study program ${KSC}`))
  await press(sa, 'execute-0')
  assert.equal((await issuer()).toLowerCase(), KSC_KEY.toLowerCase())

  await sa.goto(`${web}/pemerintah/prodi`)
  assert.equal(await ksc.locator('[data-chain]').getAttribute('data-chain'), 'terdaftar')
  await sa.goto(`${web}/pemerintah/prodi/periksa?kode=${encodeURIComponent(KSC)}`)
  const done = async (id: string) => sa.locator(`[data-check="${id}"]`).getAttribute('data-done')
  assert.equal(await done('usulan'), 'ya')
  assert.equal(await done('layanan'), 'tidak', 'no campus service configured for it yet')
  assert.equal(await done('admin'), 'tidak', 'the setup link is not used yet')
  assert.doesNotMatch(await sa.locator('main').innerText(), /rahasia|0x[0-9a-f]{64}/i, 'no secret or key on the page')

  // a non-superadmin can't open it
  const pddikti = await signIn('pddikti')
  await pddikti.goto(`${web}/pemerintah/prodi`)
  await pddikti.waitForURL(`${web}/beranda`)
})

/** A real 3:4 photo drawn in the browser (the crop needs a decodable image). */
async function photoFile(page: Page, colour: string) {
  const b64 = await page.evaluate(c => {
    const canvas = document.createElement('canvas')
    canvas.width = 900
    canvas.height = 1000
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D
    ctx.fillStyle = c
    ctx.fillRect(0, 0, 900, 1000)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(450, 420, 180, 0, Math.PI * 2)
    ctx.fill()
    return canvas.toDataURL('image/png').split(',')[1] as string
  }, colour)
  return { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }
}

async function uploadPhoto(student: Page, colour: string) {
  await student.goto(`${web}/mahasiswa/ktm`)
  await student.locator('#photo-file').setInputFiles(await photoFile(student, colour))
  await student.locator('[data-crop] canvas').waitFor()
  await student.locator('#photo-zoom').press('ArrowRight')
  return press(student, 'pas-foto')
}

const sha256 = (b: Buffer | Uint8Array) => `0x${createHash('sha256').update(b).digest('hex')}`

test('KTM pas foto: upload → reject with reason → approve → the card carries its SHA-256; private to student and campus', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const student = await signIn(DIMAS)
  assert.match(await uploadPhoto(student, '#3a6ea5'), /for approval/)

  // the campus sees it pending, rejects it with a reason; the student reads the reason
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/ktm`)
  const first = admin.locator(`[data-photo-review] li[data-nim="${DIMAS}"]`).first()
  const firstId = (await first.getAttribute('data-photo')) as string
  assert.equal(await first.locator('[data-photo-state]').getAttribute('data-photo-state'), 'pending')
  // the campus thumbnail is the real file, 600 × 800 JPEG made in the browser
  const thumb = await admin.request.get(`${web}/kampus/ktm/foto/${firstId}`)
  assert.equal(thumb.status(), 200)
  assert.equal(thumb.headers()['content-type'], 'image/jpeg')
  await first.locator('summary').click()
  await first.locator(`#foto-reason-${firstId}`).fill('Latar belakang harus polos dan wajah menghadap depan')
  await press(admin, `tolak-foto-${firstId}`)
  await student.reload()
  assert.match(await student.locator('[data-photo-state="rejected"]').innerText(), /Latar belakang harus polos/)

  // the second photo is approved; the stored file is encrypted at the campus
  await uploadPhoto(student, '#5d8f5a')
  await admin.reload()
  const second = admin.locator(`[data-photo-review] li[data-nim="${DIMAS}"][data-photo]`).first()
  const secondId = (await second.getAttribute('data-photo')) as string
  assert.notEqual(secondId, firstId)
  await press(admin, `setujui-foto-${secondId}`)
  const photos = await http('GET', `${url.campusA}/photos`, undefined, { token: adminToken() })
  const approved = photos.body.find((p: any) => String(p.id) === secondId)
  assert.equal(approved.state, 'approved')
  const blobs = readdirSync(join(tmp, 'campus-a', 'photos'))
  assert.ok(blobs.length >= 2)
  const plain = await (await admin.request.get(`${web}/kampus/ktm/foto/${secondId}`)).body()
  assert.equal(sha256(plain), approved.sha256)
  for (const f of blobs) assert.ok(!readFileSync(join(tmp, 'campus-a', 'photos', f)).includes(plain.subarray(0, 64)), 'stored encrypted')

  // the card issued now carries the approved photo's SHA-256; the student's card front shows that photo
  await admin.reload()
  await admin.locator('form[data-form="terbitkan-ktm"] select[name="nim"]').selectOption(DIMAS)
  const issued = await press(admin, 'terbitkan-ktm')
  const cardId = Number(/card #(\d+)/.exec(issued)?.[1])
  const card = await http('GET', `${url.campusA}/cards/${cardId}`, undefined, { token: adminToken() })
  assert.equal(card.body.package.disclosures.find((d: any) => d.field === 'foto').value, approved.sha256)
  assert.equal(sha256(Buffer.from(card.body.photo.split(',')[1], 'base64')), approved.sha256)
  await student.goto(`${web}/mahasiswa/ktm`)
  const href = await student.locator('[data-ktm-cards] svg[data-ktm-face="depan"] image').first().getAttribute('href')
  assert.ok(href?.startsWith('data:image/jpeg;base64,'), href ?? '')
  assert.match(await student.locator(`[data-photo="${secondId}"]`).innerText(), /used on your KTM/)
  const mine = await student.request.get(`${web}/mahasiswa/ktm/foto/${secondId}?unduh`)
  assert.equal(mine.status(), 200)
  assert.match(mine.headers()['content-disposition'] ?? '', /^attachment/)
  assert.equal(sha256(await mine.body()), approved.sha256)

  // nobody else: another student, the government, a visitor without a session
  const siti = await signIn('2305110002')
  assert.equal((await siti.request.get(`${web}/mahasiswa/ktm/foto/${secondId}`)).status(), 404)
  const gov = await signIn('pddikti')
  assert.equal((await gov.request.get(`${web}/kampus/ktm/foto/${secondId}`)).status(), 404)
  const visitor = await newPage()
  assert.equal((await visitor.request.get(`${web}/mahasiswa/ktm/foto/${secondId}`)).status(), 404)
  const sitiToken = serviceToken(SECRET[KSA], {
    sub: '2305110002',
    role: 'mahasiswa',
    program: KSA,
    nim: '2305110002',
    aud: campusAudience(KSA),
  })
  assert.equal((await fetch(`${url.campusA}/photos/${secondId}/file`, { headers: { authorization: `Bearer ${sitiToken}` } })).status, 404)

  // a newer photo approved later: "Perpanjang" replaces the card with one that carries it
  await uploadPhoto(student, '#a55d3a')
  await admin.goto(`${web}/kampus/ktm`)
  const third = admin.locator(`[data-photo-review] li[data-nim="${DIMAS}"]`).first()
  const thirdId = (await third.getAttribute('data-photo')) as string
  await press(admin, `setujui-foto-${thirdId}`)
  await admin.reload()
  await press(admin, `perpanjang-${cardId}`)
  const next = await http('GET', `${url.campusA}/cards/${cardId + 1}`, undefined, { token: adminToken() })
  const thirdSha = (await http('GET', `${url.campusA}/photos`, undefined, { token: adminToken() })).body.find(
    (p: any) => String(p.id) === thirdId,
  ).sha256
  assert.equal(next.body.package.disclosures.find((d: any) => d.field === 'foto').value, thirdSha)
  assert.equal((await http('GET', `${url.campusA}/cards/${cardId}`, undefined, { token: adminToken() })).body.state, 'DIGANTIKAN')
})
