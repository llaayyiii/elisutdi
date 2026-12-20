// The digital KTM in a real browser against real services on a real chain. KSA's semester is reported and agreed, the
// admin issues Dimas a card to the wallet he registered, Dimas shares it with his NIM hidden, the public verifier reads
// AKTIF without the NIM, a tampered link fails, the photo can be matched, the card prints at ID-1 size, the admin
// renews and then revokes it, and the same link then shows DICABUT. The card's record is also proven against the
// consortium block anchored on the public chain: pending while the card is newer than the last anchor, proven after.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { type AnchoringJob, createAnchoringJob } from '@elise/anchoring-job'
import { createApp as campusApp } from '@elise/campus-adapter'
import { type ConsortiumDeployment, connect, type PublicDeployment, studentCardRegistryAbi } from '@elise/chain'
import { type CardDisclosure, decodeCardPackage, encodeCardPackage } from '@elise/credentials'
import { studentKey } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import { proveCard } from '@elise/stateproof'
import type { Browser, Page } from 'playwright-core'
import {
  ATTESTER_AUDIENCE,
  addr,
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
  [KSA]: 'rahasia-portal-kampus-a-ktm-untuk-e2e-0001',
  PDDIKTI: 'rahasia-portal-pddikti-ktm-untuk-e2e-00002',
}
const DEMO_PASSWORD = 'sandi-demo-e2e-ktm-2026'
const NIM = '2305110003' // Dimas Pratama, aktif; his demo wallet is dev account #18
const WALLET = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0'
// ID-1 at 96 CSS px per inch
const MM = 96 / 25.4

let browser: Browser | string
let web = ''
let verifier = ''
let portalLog: () => string = () => ''
let tmp = ''
const url = { campusA: '', attester: '' }
let anchoring: AnchoringJob
let proveOpts: Omit<Parameters<typeof proveCard>[0], 'cardId'>
let consortiumRpc = { url: '', chainId: 0 }

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub: PublicDeployment = deployPublic(publicChain.rpcUrl, publicChain.chainId)

    tmp = mkdtempSync(join(tmpdir(), 'elise-ktm-'))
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
    const campus = own(
      campusApp({
        ...chain,
        campusKey: KEYS.campusA,
        programCode: KSA,
        siakadUrl: siakad,
        feederUrl: feeder,
        feederPassword: PW[KSA],
        dataDir: join(tmp, 'campus-a'),
        campusName: 'Kampus Simulasi A',
        programTitle: 'Sarjana Komputer (S1 Informatika)',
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

    // the semester behind the card: KSA reports 20251, PDDikti checks it from Neo Feeder, the campus reveals → SELARAS
    const admin = serviceToken(SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: admin })
    assert.equal(rep.status, 201, JSON.stringify(rep.body))
    const gov = serviceToken(SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    assert.equal((await http('POST', `${url.attester}/process`, undefined, { token: gov })).status, 200)
    for (let i = 0; ; i++) {
      const s = await http('GET', `${url.campusA}/status/${SEMESTER}`, undefined, { token: admin })
      if (s.body.status === 'SELARAS') break
      if (i > 100) throw new Error(`status ${JSON.stringify(s.body)}`)
      await new Promise(r => setTimeout(r, 200))
    }

    // the public chain already has an anchor from before any card exists, so a new card is "not copied yet"
    anchoring = createAnchoringJob({
      anchorKey: KEYS.anchorer,
      consortiumRpcUrl: consortium.rpcUrl,
      publicRpcUrl: publicChain.rpcUrl,
      publicChainId: publicChain.chainId,
      deployment: pub,
      rpcPollMs: 50,
    })
    assert.equal((await anchoring.anchorOnce()).action, 'anchored')
    proveOpts = { consortiumRpc: consortium.rpcUrl, publicRpc: publicChain.rpcUrl, anchorRegistry: pub.anchorRegistry, cards: dep.cards }
    consortiumRpc = { url: consortium.rpcUrl, chainId: consortium.chainId }

    const dist = buildVerifier()
    writeVerifierConfig(
      dist,
      dep,
      pub,
      { consortium: consortium.rpcUrl, public: publicChain.rpcUrl },
      {
        [KSA]: { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
      },
    )
    verifier = await serveStatic(dist)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-ktm-untuk-e2e-000000000',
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

async function signIn(login: string, width = 1280): Promise<Page> {
  const ctx = await (browser as Browser).newContext({ viewport: { width, height: 900 }, acceptDownloads: true })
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

async function submit(page: Page, form: string) {
  const f = page.locator(`form[data-form="${form}"]`)
  await f.locator('button[type="submit"]').click()
  const msg = f.locator('[data-result]')
  await msg.waitFor({ timeout: 60_000 })
  const text = await msg.innerText()
  assert.equal(await msg.getAttribute('data-result'), 'ok', `${form}: ${text}\n${portalLog().slice(-2000)}`)
  return text
}

/** Opens a verifier link and waits for the final verdict. */
async function verify(page: Page, link: string) {
  await page.goto('about:blank') // a fresh load, not a same-page hash change that could still show the previous verdict
  await page.goto(link)
  await page.locator('[data-phase="final"], [data-verdict="error"]').first().waitFor({ timeout: 60_000 })
  const final = page.locator('[data-phase="final"]')
  const anchored = page.locator('[data-check="anchored"]')
  return {
    outcome: (await final.count()) ? await final.getAttribute('data-outcome') : null,
    provisional: (await final.count()) ? (await final.getAttribute('data-provisional')) === 'true' : null,
    verdict: await page.locator('[data-verdict]').first().getAttribute('data-verdict'),
    text: await page.locator('main').innerText(),
    anchored: (await anchored.count()) ? { mark: await anchored.getAttribute('data-mark'), text: await anchored.innerText() } : null,
  }
}

test('KTM: issue → share with NIM hidden → AKTIF; tampering fails; photo match; ID-1 print; renew; revoke → DICABUT', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  // the student has no card yet: the home page says so
  const student = await signIn(NIM)
  assert.match(await student.locator('[data-section="perlu-perhatian"]').innerText(), /No digital student ID card \(KTM\) yet/)

  // the admin issues the card to the wallet Dimas registered (the form carries only the NIM)
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/ktm`)
  const candidate = admin.locator(`table[data-table="calon-ktm"] tr[data-row="${NIM}"]`)
  assert.match(await candidate.innerText(), /Dimas Pratama/)
  assert.equal(await admin.locator(`table[data-table="calon-ktm"] tr[data-row="2305110001"]`).count(), 0, 'a graduate gets no card')
  await admin.locator('form[data-form="terbitkan-ktm"] select[name="nim"]').selectOption(NIM)
  assert.match(await submit(admin, 'terbitkan-ktm'), new RegExp(`#1[\\s\\S]*${NIM}|${NIM}[\\s\\S]*#1`))
  await admin.reload()
  assert.match(await admin.locator('table[data-table="ktm"] tr[data-row="1"]').innerText(), /Dimas Pratama[\s\S]*Active/)
  assert.equal(await admin.locator('table[data-table="ktm"] tr[data-row="1"] [data-card-state]').getAttribute('data-card-state'), 'AKTIF')

  // the student's card: both faces, NIM hidden by default in the shared link
  await student.goto(`${web}/mahasiswa/ktm`)
  await student.locator('[data-ktm-cards] svg[data-ktm-face="depan"]').waitFor()
  assert.match(await student.locator('main').innerText(), /KTM #1/)
  const nimBox = student.locator('input[data-field="nim"]')
  if (await nimBox.isChecked()) await nimBox.uncheck()
  assert.equal(await student.locator('input[data-field="nama"]').isChecked(), true)
  const link = (await student.locator('[data-ktm-link]').getAttribute('href')) as string
  assert.ok(link.startsWith(`${verifier}/ktm/#`), link)
  assert.ok(!link.includes(NIM), 'the NIM is not in the link')
  assert.ok(Number(await student.locator('[data-ktm-cards] [data-ktm-qr]').getAttribute('data-ktm-qr')) > 0, 'the back face has a QR')
  const pkg = decodeCardPackage(link)
  assert.deepEqual(
    pkg.entries.filter(e => 'value' in e).map(e => e.field),
    ['nama', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto'],
  )

  // the public verifier: AKTIF on the consortium, the name and programme, no NIM anywhere on the page; not yet anchored,
  // so the headline waits for the anchor (amber), never plain "genuine and ACTIVE"
  const check = await student.context().newPage()
  let v = await verify(check, link)
  assert.equal(v.outcome, 'aktif', v.text)
  assert.equal(v.provisional, true, v.text)
  assert.equal(v.verdict, 'warn', v.text)
  assert.match(v.text, /Verified — awaiting anchor/)
  assert.doesNotMatch(v.text, /This student ID card is genuine and ACTIVE/)
  assert.match(v.text, /Dimas Pratama/)
  assert.match(v.text, /Informatika/)
  assert.doesNotMatch(v.text, new RegExp(NIM))
  assert.match((await check.locator('[data-hidden-fields]').getAttribute('data-hidden-fields')) ?? '', /nim/)
  // the card is newer than the last anchor: its public proof is pending, the card still reads AKTIF
  assert.equal(v.anchored?.mark, 'warn', v.text)
  assert.match(v.anchored?.text ?? '', /issued after the last copy to the public chain/)

  // the next anchor covers it: the record proven at the anchored block equals the contract's own answer
  assert.equal((await anchoring.anchorOnce()).action, 'anchored')
  const proven = await proveCard({ ...proveOpts, cardId: 1n })
  assert.equal(proven.state, 'proven', proven.state === 'unavailable' ? proven.reason : '')
  if (proven.state !== 'proven') return
  const { client } = connect(consortiumRpc.url, consortiumRpc.chainId)
  const onChain = await client.readContract({
    address: proveOpts.cards,
    abi: studentCardRegistryAbi,
    functionName: 'card',
    args: [1n],
    blockNumber: proven.blockNumber,
  })
  // issued to Dimas's KTM-only address (derived from his wallet), backed by his KTM record: neither is what his
  // diploma, scholarships or objections show on-chain
  assert.equal(onChain.holder, addr(studentKey(NIM, 'card')))
  assert.notEqual(onChain.holder, WALLET)
  assert.deepEqual(
    {
      programId: proven.programId,
      cardHash: proven.cardHash,
      subject: proven.subject,
      holder: proven.holder,
      issuer: proven.issuer,
      semesterId: proven.semesterId,
      issuedAt: proven.issuedAt,
      validUntil: proven.validUntil,
      revokedAt: proven.revokedAt,
      replacedBy: proven.replacedBy,
    },
    {
      programId: onChain.programId,
      cardHash: onChain.cardHash,
      subject: onChain.subject,
      holder: onChain.holder.toLowerCase(),
      issuer: onChain.issuer.toLowerCase(),
      semesterId: Number(onChain.semesterId),
      issuedAt: Number(onChain.issuedAt),
      validUntil: Number(onChain.validUntil),
      revokedAt: Number(onChain.revokedAt),
      replacedBy: Number(onChain.replacedBy),
    },
  )
  v = await verify(check, link)
  assert.equal(v.outcome, 'aktif', v.text)
  assert.equal(v.anchored?.mark, 'ok', v.text)
  assert.match(v.anchored?.text ?? '', /match the copy of the ELISE record on the public chain/)
  assert.equal(v.provisional, false, v.text)
  assert.equal(v.verdict, 'ok', v.text)
  assert.match(v.text, /This student ID card is genuine and ACTIVE/)

  // holder proof: "link only" until the checker's request is answered; Dimas opens it on his KTM page (as the QR
  // would), sees who asks, signs with his card key (demo wallet, his dev key) and hands back the answer → confirmed
  const holderStep = check.locator('[data-how-step="holder"]')
  assert.match((await holderStep.textContent()) ?? '', /Holder not confirmed \(link only\)/)
  await check.locator('[data-holder-start]').click()
  const request = (await check.locator('[data-holder-challenge]').getAttribute('data-holder-challenge')) as string
  await student.goto(`${web}/mahasiswa/ktm?tantangan=${encodeURIComponent(request)}`)
  const proof = student.locator('[data-section="bukti-pemegang"]')
  await proof.locator('[data-holder-request]').waitFor()
  assert.match(
    await proof.innerText(),
    new RegExp(`${new URL(verifier).host} \\(website\\) asks you to prove you hold student card \\(KTM\\) #1`),
  )
  if (await proof.locator('[data-wallet="import-dev"]').count()) await proof.locator('[data-wallet="import-dev"]').click()
  await proof.locator('[data-holder-sign]').click()
  await proof.locator('[data-holder-answer]').waitFor()
  const answer = (await proof.locator('[data-holder-answer]').getAttribute('data-holder-answer')) as string
  await check.locator('[data-holder-answer]').fill(answer)
  await check.locator('[data-holder-check]').click()
  await check.locator('[data-holder-result="confirmed"]').waitFor()
  assert.equal(await holderStep.getAttribute('data-mark'), 'ok')
  // a request cut off when copied is refused before anything is signed
  await student.goto(`${web}/mahasiswa/ktm?tantangan=${encodeURIComponent(request.slice(0, -12))}`)
  await proof.locator('[data-holder-refused="unreadable"]').waitFor()

  // photo match: the photo file the student downloads matches; another image does not
  const [photo] = await Promise.all([student.waitForEvent('download'), student.locator('[data-ktm-export="foto"]').click()])
  const photoPath = join(tmp, 'foto.svg')
  await photo.saveAs(photoPath)
  await check.locator('[data-testid="photo-input"]').setInputFiles(photoPath)
  await check.locator('[data-photo-match="cocok"]').waitFor()
  const other = join(tmp, 'lain.svg')
  writeFileSync(other, readFileSync(photoPath, 'utf8').replace('</svg>', '<!-- x --></svg>'))
  await check.locator('[data-testid="photo-input"]').setInputFiles(other)
  await check.locator('[data-photo-match="beda"]').waitFor()

  // a tampered link: another name in a valid package → PALSU; a character flipped in the link → not AKTIF
  const forged = structuredClone(pkg)
  const nama = forged.entries[0] as CardDisclosure
  nama.value = 'Dimas Pratama Putra'
  v = await verify(check, `${verifier}/ktm/#${encodeCardPackage(forged)}`)
  assert.equal(v.outcome, 'palsu', v.text)
  assert.match(v.text, /FORGED/)
  const i = link.length - 40
  v = await verify(check, `${link.slice(0, i)}${link[i] === 'A' ? 'B' : 'A'}${link.slice(i + 1)}`)
  assert.notEqual(v.outcome, 'aktif', v.text)

  // print: only the two faces, each on an ID-1 page
  await student.emulateMedia({ media: 'print' })
  const faces = student.locator('[data-ktm-print] > svg')
  assert.equal(await faces.count(), 2)
  for (const box of await faces.evaluateAll(els => els.map(e => e.getBoundingClientRect().toJSON()))) {
    assert.ok(Math.abs(box.width - 85.6 * MM) < 1.5, `width ${box.width}`)
    assert.ok(Math.abs(box.height - 54 * MM) < 1.5, `height ${box.height}`)
  }
  assert.equal(await student.locator('[data-ktm-cards]').isVisible(), false, 'the dashboard is left out of the print')
  const printed = Buffer.from(await student.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1')
  const boxes = [...printed.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map(m => [Number(m[1]), Number(m[2])])
  assert.equal(boxes.length, 2, `two pages, front and back: ${JSON.stringify(boxes)}`)
  for (const [w, h] of boxes) assert.ok(Math.abs((w as number) - 242.65) < 1.5 && Math.abs((h as number) - 153.07) < 1.5, `${w}×${h} pt`)
  await student.emulateMedia({ media: 'screen' })

  // the downloadable PDF is ID-1 too
  const [pdf] = await Promise.all([student.waitForEvent('download'), student.locator('[data-ktm-export="pdf"]').click()])
  const pdfPath = join(tmp, 'ktm.pdf')
  await pdf.saveAs(pdfPath)
  const pdfText = readFileSync(pdfPath).toString('latin1')
  assert.ok(pdfText.startsWith('%PDF-'))
  assert.equal(pdfText.match(/\/MediaBox \[0 0 242\.65 153\.07\]/g)?.length, 2)
  const [png] = await Promise.all([student.waitForEvent('download'), student.locator('[data-ktm-export="png"]').click()])
  assert.match(png.suggestedFilename(), /^KTM-2305110003\.png$/)

  // renewal for the next semester keeps the card (and the printed QR) valid for longer
  await admin.goto(`${web}/kampus/ktm`)
  assert.match(await submit(admin, 'perpanjang-1'), /#1/)

  // the admin revokes; the very same link now reads DICABUT
  await admin.goto(`${web}/kampus/ktm`)
  const row = admin.locator('table[data-table="ktm"] tr[data-row="1"]')
  await row.locator('summary').click()
  await row.locator('input[name="reason"]').fill('Mengundurkan diri')
  await row.locator('form[data-form="cabut-ktm-1"] button[type="submit"]').click()
  // the row's actions go away once the card is no longer live; its state shows the result
  await admin.locator('table[data-table="ktm"] tr[data-row="1"] [data-card-state="DICABUT"]').waitFor({ timeout: 60_000 })
  assert.match(await admin.locator('table[data-table="ktm"] tr[data-row="1"]').innerText(), /Mengundurkan diri/)
  v = await verify(check, link)
  assert.equal(v.outcome, 'dicabut', v.text)
  assert.match(v.text, /REVOKED/)
  // a revoked card never reads as an active student, whatever status it was signed with
  assert.doesNotMatch(v.text, /Active student/)
  assert.match(v.text, /Not valid: the card was revoked by the campus/)
  // the revocation is newer than the last anchor; once anchored, the public copy shows it too
  assert.equal(v.anchored?.mark, 'warn', v.text)
  assert.match(v.anchored?.text ?? '', /latest revocation( and renewal)? has not been copied yet/)
  assert.equal((await anchoring.anchorOnce()).action, 'anchored')
  v = await verify(check, link)
  assert.equal(v.outcome, 'dicabut', v.text)
  assert.equal(v.anchored?.mark, 'ok', v.text)
  await student.goto(`${web}/mahasiswa/ktm`)
  assert.match(await student.locator('main').innerText(), /revoked this KTM: Mengundurkan diri/)
})

test('KTM: a student reads only their own card; issuing and revoking are the admin’s', { timeout: 120_000 }, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const token = (nim: string) => serviceToken(SECRET[KSA], { sub: nim, role: 'mahasiswa', program: KSA, nim, aud: campusAudience(KSA) })
  assert.equal((await http('GET', `${url.campusA}/cards/1`, undefined, { token: token(NIM) })).status, 200)
  assert.equal((await http('GET', `${url.campusA}/cards/1`, undefined, { token: token('2305110002') })).status, 403)
  const others = await http('GET', `${url.campusA}/cards`, undefined, { token: token('2305110002') })
  assert.deepEqual(others.body, [])
  assert.equal(
    (await http('POST', `${url.campusA}/cards`, { nim: '2305110002', holder: WALLET }, { token: token('2305110002') })).status,
    403,
  )
  assert.equal((await http('POST', `${url.campusA}/cards/1/revoke`, { reason: 'x' }, { token: token(NIM) })).status, 403)
  // a graduate can't get a card, whatever wallet is named
  const admin = serviceToken(SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
  const grad = await http('POST', `${url.campusA}/cards`, { nim: '2305110001', holder: WALLET }, { token: admin })
  assert.equal(grad.status, 409)
  assert.match(grad.body.error, /lulus/)
  // the student page is the student's own; campus pages stay closed to them
  const student = await signIn('2305110002')
  await student.goto(`${web}/kampus/ktm`)
  assert.equal(new URL(student.url()).pathname, '/beranda')
  await student.goto(`${web}/mahasiswa/ktm`)
  assert.match(await student.locator('main').innerText(), /No digital student ID card \(KTM\) yet/)
})
