// Campus documents in a real browser against a real campus-adapter on a real chain. The KSA admin uploads a PDF on
// /kampus/dokumen: it is encrypted at the campus and its SHA-256 notarized in DocumentRegistry. The public verifier,
// given the very same file, confirms it (awaiting the anchor at first, then proven at the anchored block); a copy with one changed byte is not found; after the admin revokes it the
// verifier shows it revoked. A yudisium carries its SK and a revision its evidence; the government sees how many
// changed grades came without evidence, never the files.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as campusApp } from '@elise/campus-adapter'
import { anchorRegistryAbi, type ConsortiumDeployment, connect, type PublicDeployment, send } from '@elise/chain'
import { demoPdf } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, Page } from 'playwright-core'
import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  ATTESTER_AUDIENCE,
  campusAudience,
  cleanup,
  deployConsortium,
  deployPublic,
  http,
  KEYS,
  KSA,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { buildVerifier, launchBrowser, serveStatic, writeVerifierConfig } from '../src/verifier.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa' }
const SECRET = {
  [KSA]: 'rahasia-portal-kampus-a-dokumen-e2e-000001',
  PDDIKTI: 'rahasia-portal-pddikti-dokumen-e2e-0000002',
}
const FILES_KEY = 'kunci-berkas-kampus-a-untuk-e2e-dokumen-0001'
const DEMO_PASSWORD = 'sandi-demo-e2e-dokumen-2026'
const SITI = '2305110002'

let browser: Browser | string
let web = ''
let verifier = ''
let portalLog: () => string = () => ''
let tmp = ''
const url = { campusA: '', attester: '', siakad: '' }
/** Records the consortium's latest block hash in the public AnchorRegistry, as the anchoring job would. */
let anchorNow: () => Promise<bigint> = async () => 0n
const sha256Hex = (b: Uint8Array) => `0x${createHash('sha256').update(b).digest('hex')}`
const admin = () => serviceToken(SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub: PublicDeployment = deployPublic(publicChain.rpcUrl, publicChain.chainId)
    const consortiumConn = connect(consortium.rpcUrl, consortium.chainId)
    const publicConn = connect(publicChain.rpcUrl, publicChain.chainId)
    anchorNow = async () => {
      const block = await consortiumConn.client.getBlock()
      await send(publicConn, privateKeyToAccount(KEYS.anchorer as Hex), {
        address: pub.anchorRegistry,
        abi: anchorRegistryAbi,
        functionName: 'anchor',
        args: [block.number, block.hash],
      })
      return block.number
    }

    tmp = mkdtempSync(join(tmpdir(), 'elise-dokumen-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const chain = { rpcUrl: consortium.rpcUrl, chainId: consortium.chainId, deployment: dep, rpcPollMs: 50 }
    const campus = own(
      campusApp({
        ...chain,
        campusKey: KEYS.campusA,
        programCode: KSA,
        siakadUrl: url.siakad,
        feederUrl: feeder,
        feederPassword: PW[KSA],
        dataDir: join(tmp, 'campus-a'),
        campusName: 'Kampus Simulasi A',
        programTitle: 'Sarjana Komputer (S1 Informatika)',
        auth: { secret: SECRET[KSA] },
        filesKey: FILES_KEY,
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
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-dokumen-e2e-00000000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: String(SEMESTER),
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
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

async function signIn(login: string): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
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

async function submit(page: Page, form: string, want: 'ok' | 'error' = 'ok') {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const msg = f.locator('[data-result]')
  await msg.waitFor({ timeout: 60_000 })
  const text = await msg.innerText()
  assert.equal(await msg.getAttribute('data-result'), want, `${form}: ${text}\n${portalLog().slice(-2000)}`)
  return text
}

/** The verifier's document page, given a file: its final outcome and text. */
async function checkFile(page: Page, file: { name: string; buffer: Buffer }) {
  await page.goto('about:blank')
  await page.goto(`${verifier}/dokumen/`)
  await page.locator('[data-testid="document-input"]').setInputFiles({ ...file, mimeType: 'application/pdf' })
  const final = page.locator('[data-phase="final"]')
  await final.waitFor({ timeout: 60_000 })
  return {
    outcome: await final.getAttribute('data-outcome'),
    provisional: await final.getAttribute('data-provisional'),
    text: await final.innerText(),
  }
}

test('documents: upload → notarized → verifier confirms the same file; a changed byte is not found; revoke → revoked', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const bytes = Buffer.from(demoPdf('Ijazah 1998 a.n. Budi Santoso', ['Pindaian ijazah pra-digital, arsip fakultas.']))
  const pdfPath = join(tmp, 'ijazah-lama-budi.pdf')
  writeFileSync(pdfPath, bytes)
  const sha = sha256Hex(bytes)

  const page = await signIn('admin.ksa')
  await page.goto(`${web}/kampus/dokumen`)
  assert.match(await page.locator('main').innerText(), /No documents yet/)

  // a text file named .pdf is refused by its content
  const fake = join(tmp, 'palsu.pdf')
  writeFileSync(fake, '<html>bukan pdf</html>')
  await page.locator('form[data-form="unggah-dokumen"] input[name="file"]').setInputFiles(fake)
  assert.match(await submit(page, 'unggah-dokumen', 'error'), /Hanya PDF, PNG, atau JPEG/)

  await page.goto(`${web}/kampus/dokumen`)
  await page.locator('form[data-form="unggah-dokumen"] select[name="kind"]').selectOption('3')
  await page.locator('form[data-form="unggah-dokumen"] input[name="file"]').setInputFiles(pdfPath)
  await page.locator('form[data-form="unggah-dokumen"] textarea[name="note"]').fill('Arsip alumni 1998')
  assert.match(await submit(page, 'unggah-dokumen'), /recorded as Older diploma \(pre-digital\)/)
  await page.reload()
  const row = page.locator(`table[data-table="dokumen"] tr[data-row="${sha}"]`)
  assert.match(await row.innerText(), /Older diploma[\s\S]*ijazah-lama-budi\.pdf[\s\S]*Recorded/)
  assert.equal(await row.locator('[data-chain]').getAttribute('data-chain'), 'RECORDED')
  const verifierLink = row.getByRole('link', { name: /Check authenticity/ })
  assert.equal(await verifierLink.getAttribute('href'), `${verifier}/dokumen/`)

  // the same file again is not recorded twice
  await page.locator('form[data-form="unggah-dokumen"] input[name="file"]').setInputFiles(pdfPath)
  assert.match(await submit(page, 'unggah-dokumen'), /already recorded/)

  // encrypted at rest: no stored file is the PDF; the admin's download is
  const files = readdirSync(join(tmp, 'campus-a', 'files'))
  assert.deepEqual(files, [`${sha.slice(2)}.enc`])
  const stored = readFileSync(join(tmp, 'campus-a', 'files', files[0] as string))
  assert.equal(stored.includes(Buffer.from('%PDF')), false)
  assert.equal(stored.includes(Buffer.from('Budi Santoso')), false)
  const down = await page.request.get(`${web}/kampus/dokumen/${sha}`)
  assert.equal(down.status(), 200)
  assert.deepEqual(Buffer.from(await down.body()), bytes)

  // the public verifier, from the same file in the browser: recorded and valid; one changed byte: not recorded
  const check = await page.context().newPage()
  let v = await checkFile(check, { name: 'ijazah-lama-budi.pdf', buffer: bytes })
  // recorded after the last anchor: verified on the ELISE network, awaiting the anchor
  assert.equal(v.outcome, 'valid', v.text)
  assert.equal(v.provisional, 'true', v.text)
  assert.match(v.text, /Verified — awaiting anchor/)
  assert.match(v.text, /awaiting anchor[\s\S]*How this was checked/)
  const anchoredAt = await anchorNow()
  v = await checkFile(check, { name: 'ijazah-lama-budi.pdf', buffer: bytes })
  assert.equal(v.outcome, 'valid', v.text)
  assert.equal(v.provisional, 'false', v.text)
  assert.match(v.text, /recorded and valid/)
  assert.match(v.text, new RegExp(`State proof \\(eth_getProof\\) at consortium block #${anchoredAt}`))
  assert.match(v.text, /Seal check not applicable \(development chain\)/)
  assert.match(v.text, /Pre-digital diploma/)
  assert.match(v.text, /Kampus Simulasi A/)
  const changed = Buffer.from(bytes)
  changed[changed.length - 3] = changed[changed.length - 3] === 0x46 ? 0x47 : 0x46
  v = await checkFile(check, { name: 'ijazah-lama-budi.pdf', buffer: changed })
  assert.equal(v.outcome, 'notFound', v.text)
  assert.match(v.text, /not recorded/)

  // the admin revokes with a reason; the verifier now says revoked
  await page.goto(`${web}/kampus/dokumen`)
  const r = page.locator(`table[data-table="dokumen"] tr[data-row="${sha}"]`)
  await r.locator('summary').click()
  await r.locator('input[name="reason"]').fill('Pindaian buram, diganti pindaian baru')
  await r.locator(`form[data-form="cabut-dokumen-${sha.slice(2, 10)}"] button[type="submit"]`).click()
  // the revoke form goes away once the document is revoked; the row's chain state shows the result
  await page.locator(`table[data-table="dokumen"] tr[data-row="${sha}"] [data-chain="REVOKED"]`).waitFor({ timeout: 60_000 })
  assert.match(await r.innerText(), /Pindaian buram/)
  v = await checkFile(check, { name: 'ijazah-lama-budi.pdf', buffer: bytes })
  assert.equal(v.outcome, 'revoked', v.text)
  assert.match(v.text, /has been revoked/)

  // nobody else gets the file: a student and the government get 404 from the portal, the dosen reads without upload
  const student = await signIn(SITI)
  assert.equal((await student.request.get(`${web}/kampus/dokumen/${sha}`)).status(), 404)
  const gov = await signIn('pddikti')
  assert.equal((await gov.request.get(`${web}/kampus/dokumen/${sha}`)).status(), 404)
  const dosen = await signIn('dosen.ksa')
  await dosen.goto(`${web}/kampus/dokumen`)
  assert.equal(await dosen.locator('form[data-form="unggah-dokumen"]').count(), 0)
  assert.equal((await dosen.request.get(`${web}/kampus/dokumen/${sha}`)).status(), 200)
  const anon = await (browser as Browser).newContext()
  onCleanup(() => anon.close())
  assert.equal((await anon.request.get(`${web}/kampus/dokumen/${sha}`)).status(), 404)
})

test('documents: the SK travels with the yudisium, the evidence with the revision; the government sees revisions without evidence', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const page = await signIn('admin.ksa')

  // yudisium with its SK, through the portal form
  const sk = Buffer.from(demoPdf('SK Yudisium 021/KSA/2026', [`Siti Rahmawati (${SITI}) lulus.`]))
  const skPath = join(tmp, 'sk-yudisium.pdf')
  writeFileSync(skPath, sk)
  await page.goto(`${web}/kampus/yudisium?semester=${SEMESTER}`)
  await page.locator('form[data-form="yudisium"] select[name="nim"]').selectOption(SITI)
  await page.locator('form[data-form="yudisium"] input[name="sk"]').setInputFiles(skPath)
  assert.match(await submit(page, 'yudisium'), /its decree is recorded on the ELISE network/)
  await page.reload()
  const skLink = page.locator(`[data-sk="${SITI}"]`)
  assert.equal(await skLink.getAttribute('href'), `/kampus/dokumen/${sha256Hex(sk)}`)

  // the first report, PDDikti's check → SELARAS; then a grade changes in SIAKAD and the revision carries evidence
  const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: admin() })
  assert.equal(rep.status, 201, JSON.stringify(rep.body))
  const gov = serviceToken(SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
  assert.equal((await http('POST', `${url.attester}/process`, undefined, { token: gov })).status, 200)
  for (let i = 0; ; i++) {
    const s = await http('GET', `${url.campusA}/status/${SEMESTER}`, undefined, { token: admin() })
    if (s.body.status === 'SELARAS') break
    if (i > 100) throw new Error(`status ${JSON.stringify(s.body)}`)
    await new Promise(r => setTimeout(r, 200))
  }
  const change = async (score: number) =>
    assert.equal(
      (await http('POST', `${url.siakad}/grades`, { program: KSA, semester: SEMESTER, nim: '2305110003', courseCode: 'IF2201', score }))
        .status,
      200,
    )
  await change(81)
  const ev = Buffer.from(demoPdf('Berita acara banding IF2201', ['Nilai 2305110003 dikoreksi menjadi 81.']))
  const evPath = join(tmp, 'banding.pdf')
  writeFileSync(evPath, ev)
  await page.goto(`${web}/kampus/pelaporan?semester=${SEMESTER}`)
  await page.locator('form[data-form="lapor"] textarea[name="reason"]').fill('Koreksi nilai IF2201 setelah banding')
  await page.locator('form[data-form="lapor"] input[name="evidence"]').setInputFiles(evPath)
  assert.match(await submit(page, 'lapor'), /correction evidence is recorded on the network/)
  await page.reload()
  assert.match(await page.locator('table[data-table="riwayat-laporan"]').innerText(), /Download correction evidence/)

  // a second change, revised without evidence (straight to the campus API)
  await change(84)
  const bare = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'Koreksi kedua' }, { token: admin() })
  assert.equal(bare.status, 201, JSON.stringify(bare.body))

  await page.goto(`${web}/kampus/dokumen`)
  const kinds = await page.locator('table[data-table="dokumen"]').innerText()
  assert.match(kinds, /Graduation decree \(SK yudisium\)/)
  assert.match(kinds, /Grade revision evidence/)

  // the government: one revision with one changed grade without evidence, and no access to the files
  const lldikti = await signIn('lldikti')
  await lldikti.goto(`${web}/pemerintah/status`)
  const card = lldikti.locator(`[data-section="revisi-tanpa-bukti"] tr[data-row="${KSA}"]`)
  assert.match(await card.innerText(), /2\s+2\s+1 grade · 1 revision/)
  assert.equal((await lldikti.request.get(`${web}/kampus/dokumen/${sha256Hex(ev)}`)).status(), 404)
})
