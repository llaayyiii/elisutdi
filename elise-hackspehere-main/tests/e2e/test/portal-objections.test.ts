// Grade objections in a real browser against real services on a real chain. Dimas files an objection to a grade with
// the demo wallet in his browser (EIP-712, relayed by the campus-adapter), the KSA admin responds and then resolves it,
// Dimas sees each new state, the government sees the per-program counts, and the chain holds the same states with the
// salted NIM hash of the agreed report as subject. API checks: a bad signature, someone else's grade, and transitions
// the registry no longer allows are refused before or by the chain.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as campusApp } from '@elise/campus-adapter'
import { type ConsortiumDeployment, connect, OBJECTION_STATE, objectionRegistryAbi, programIdOf } from '@elise/chain'
import { FILE_OBJECTION_TYPES, objectionDomain } from '@elise/hashing/typed-data'
import { studentKey } from '@elise/local'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import type { Browser, Page } from 'playwright-core'
import type { Hex } from 'viem'
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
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
  [KSA]: 'rahasia-portal-kampus-a-keberatan-e2e-0001',
  PDDIKTI: 'rahasia-portal-pddikti-keberatan-e2e-00002',
}
const DEMO_PASSWORD = 'sandi-demo-e2e-keberatan-2026'
const NIM = '2305110003' // Dimas Pratama; his demo wallet is dev account #18
const COURSE = 'IF2203'
const WALLET = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0'
const REASON = 'Nilai UAS Jaringan Komputer saya 78, tetapi yang tercatat di SIAKAD 58.'
const RESPONSE = 'Lembar jawaban UAS Anda sedang diperiksa ulang oleh dosen pengampu.'
const OUTCOME = 'Setelah diperiksa ulang, skor UAS memang 58; nilai tetap.'

let browser: Browser | string
let web = ''
let portalLog: () => string = () => ''
let dep: ConsortiumDeployment
let rpcUrl = ''
const url = { campusA: '' }
const token = {
  admin: () => serviceToken(SECRET[KSA], { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) }),
  dosen: () => serviceToken(SECRET[KSA], { sub: 'dosen.ksa', role: 'dosen', program: KSA, aud: campusAudience(KSA) }),
  student: (nim: string) => serviceToken(SECRET[KSA], { sub: nim, role: 'mahasiswa', program: KSA, nim, aud: campusAudience(KSA) }),
}

before(
  async () => {
    browser = await launchBrowser()
    if (typeof browser === 'string') return
    const consortium = await startAnvil()
    rpcUrl = consortium.rpcUrl
    dep = deployConsortium(consortium.rpcUrl, consortium.chainId)

    const tmp = mkdtempSync(join(tmpdir(), 'elise-keberatan-'))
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
        auth: { secret: SECRET[KSA] },
      }),
    )
    campus.poll(300)
    url.campusA = await listen(campus.app)
    const attester = await listen(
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

    // the semester of the grade: reported and agreed, so its proof shows the subject the objection must carry
    const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER }, { token: token.admin() })
    assert.equal(rep.status, 201, JSON.stringify(rep.body))
    const gov = serviceToken(SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    assert.equal((await http('POST', `${attester}/process`, undefined, { token: gov })).status, 200)
    for (let i = 0; ; i++) {
      const s = await http('GET', `${url.campusA}/status/${SEMESTER}`, undefined, { token: token.admin() })
      if (s.body.status === 'SELARAS') break
      if (i > 100) throw new Error(`status ${JSON.stringify(s.body)}`)
      await new Promise(r => setTimeout(r, 200))
    }

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-keberatan-e2e-0000000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      ELISE_SEMESTERS: String(SEMESTER),
      CAMPUS_SERVICES: JSON.stringify({
        [KSA]: { url: url.campusA, secret: SECRET[KSA], campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
      }),
      ATTESTER_URL: attester,
      ATTESTER_SECRET: SECRET.PDDIKTI,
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

const registry = () => ({ address: dep.objections, abi: objectionRegistryAbi }) as const
async function chainState(id: number) {
  const { client } = connect(rpcUrl, dep.chainId)
  const [o, trail] = await Promise.all([
    client.readContract({ ...registry(), functionName: 'objection', args: [BigInt(id)] }),
    client.readContract({ ...registry(), functionName: 'trail', args: [BigInt(id)] }),
  ])
  return { ...o, stateName: OBJECTION_STATE[o.state], trail }
}

test('objection: student signs in the browser → FILED; campus responds → RESPONDED; resolves → RESOLVED; all on-chain', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  // Dimas loads his demo wallet (dev key #18), which is the wallet registered on his account
  const student = await signIn(NIM)
  await student.goto(`${web}/mahasiswa/keberatan`)
  assert.match(await student.locator('main').innerText(), /You have not filed any objections/)
  await student.locator('[data-wallet="import-dev"]').first().click()
  await student.locator('[data-wallet-state="registered"]').waitFor()

  // on the grades page: "File an objection" on IF2203, write the reason, sign and file
  await student.goto(`${web}/mahasiswa/nilai`)
  await student.locator(`table[data-table="nilai-${SEMESTER}"] [data-objection-open="${COURSE}"]`).click()
  const sheet = student.locator(`[data-objection-sheet="${COURSE}"]`)
  await sheet.locator('textarea').fill(REASON)
  await sheet.locator('[data-objection-submit]').click()
  const msg = sheet.locator('[data-result]')
  await msg.waitFor({ timeout: 60_000 }).catch(async e => {
    throw new Error(`${(e as Error).message}\n${await sheet.innerText()}\n${portalLog().slice(-3000)}`)
  })
  assert.equal(await msg.getAttribute('data-result'), 'ok', `${await msg.innerText()}\n${portalLog().slice(-2000)}`)
  assert.match(await msg.innerText(), /Objection #0 on IF2203/)

  // on-chain: FILED, signed with the key of Dimas's objection-only address (derived from his wallet in the browser),
  // relayed by the campus key; the subject is his NIM hash salted for objections, not the one of his grade leaves
  let o = await chainState(0)
  assert.equal(o.stateName, 'FILED')
  assert.equal(o.student, addr(studentKey(NIM, 'objection')))
  assert.notEqual(o.student, WALLET)
  assert.equal(o.programId, programIdOf(KSA))
  assert.equal(o.semesterId, SEMESTER)
  assert.equal(o.kind, 1)
  const proof = await http('GET', `${url.campusA}/proof?semester=${SEMESTER}&nim=${NIM}&course=${COURSE}`, undefined, {
    token: token.student(NIM),
  })
  assert.equal(proof.status, 200, JSON.stringify(proof.body))
  assert.match(o.subject, /^0x[0-9a-f]{64}$/)
  assert.notEqual(o.subject, proof.body.fields[0], 'never the nimHash a grade proof or diploma discloses')
  const relayed = await http('GET', `${url.campusA}/objections/0`, undefined, { token: token.admin() })
  assert.equal(relayed.body.statementOk, true)
  assert.equal(relayed.body.text, REASON)

  // the grades row now shows the objection's state instead of the button
  await student.reload()
  await student.locator(`[data-objection-row="${COURSE}"] [data-objection-state="FILED"]`).waitFor()

  // the admin sees it with the text and the student's name, and responds
  const admin = await signIn('admin.ksa')
  await admin.goto(`${web}/kampus/keberatan`)
  const row = admin.locator('table[data-table="keberatan"] tr[data-row="0"]')
  assert.match(await row.innerText(), /Dimas Pratama[\s\S]*IF2203[\s\S]*Nilai UAS Jaringan Komputer[\s\S]*Filed/)
  await row.locator('[data-objection-action="respond"] summary').click()
  await row.locator('form[data-form="tanggapi-0"] textarea').fill(RESPONSE)
  // the row's answer forms go once the state moves on; its state badge shows the result
  await row.locator('form[data-form="tanggapi-0"] button[type="submit"]').click()
  await row.locator('[data-objection-state="RESPONDED"]').waitFor({ timeout: 60_000 })
  o = await chainState(0)
  assert.equal(o.stateName, 'RESPONDED')
  assert.equal(o.trail.length, 2)
  assert.equal(o.trail[1]?.by, addr(KEYS.campusA), 'the response is written with the campus key')

  // Dimas sees the response
  await student.goto(`${web}/mahasiswa/keberatan`)
  const card = student.locator('[data-objection="0"]')
  await card.locator('[data-objection-state="RESPONDED"]').waitFor()
  assert.match(await card.innerText(), new RegExp(RESPONSE))
  assert.equal(await card.locator('[data-statement-ok]').count(), 1)

  // the government sees one open objection for KSA, without its text
  const gov = await signIn('pddikti')
  await gov.goto(`${web}/pemerintah/status`)
  const counts = gov.locator(`table[data-table="keberatan-prodi"] tr[data-row="${KSA}"]`)
  assert.equal(await counts.locator('[data-count="open"]').innerText(), '1')
  assert.doesNotMatch(await gov.locator('main').innerText(), /Jaringan Komputer saya 78/)

  // the admin resolves it as rejected
  await admin.goto(`${web}/kampus/keberatan`)
  const again = admin.locator('table[data-table="keberatan"] tr[data-row="0"]')
  await again.locator('[data-objection-action="resolve"] summary').click()
  await again.locator('form[data-form="selesaikan-0"] select[name="outcome"]').selectOption('DITOLAK')
  await again.locator('form[data-form="selesaikan-0"] textarea').fill(OUTCOME)
  await again.locator('form[data-form="selesaikan-0"] button[type="submit"]').click()
  await again.locator('[data-objection-state="RESOLVED"] [data-objection-outcome="DITOLAK"]').waitFor({ timeout: 60_000 })
  o = await chainState(0)
  assert.equal(o.stateName, 'RESOLVED')
  assert.equal(o.trail.length, 3)

  // Dimas sees the outcome; he may file again on the same grade now that it is closed
  await student.goto(`${web}/mahasiswa/keberatan`)
  await student.locator('[data-objection="0"] [data-objection-state="RESOLVED"] [data-objection-outcome="DITOLAK"]').waitFor()
  assert.match(await student.locator('[data-objection="0"]').innerText(), new RegExp(OUTCOME))
  await student.goto(`${web}/mahasiswa/nilai`)
  await student.locator(`[data-objection-open="${COURSE}"]`).waitFor()
  await gov.reload()
  assert.equal(await counts.locator('[data-count="open"]').innerText(), '0')
  assert.equal(await counts.locator('[data-count="resolved"]').innerText(), '1')

  // another student without their wallet in this browser can't sign
  const siti = await signIn('2305110002')
  await siti.goto(`${web}/mahasiswa/nilai`)
  await siti.locator('[data-objection-open]').first().click()
  await siti.locator('[data-wallet-problem]').waitFor()
  assert.equal(await siti.locator('[data-objection-submit]').isDisabled(), true)
})

test('objection API on the chain: bad signatures, other students and closed objections are refused', {
  timeout: 300_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)
  const dimas = mnemonicToAccount('test test test test test test test test test test test junk', { addressIndex: 18 })
  assert.equal(dimas.address, WALLET)
  const filing = { semester: SEMESTER, course: 'IF2201', text: 'Nilai tugas Struktur Data saya belum masuk.', wallet: WALLET }
  const draft = await http('POST', `${url.campusA}/objections/draft`, filing, { token: token.student(NIM) })
  assert.equal(draft.status, 200, JSON.stringify(draft.body))
  const sign = (account: { signTypedData: typeof dimas.signTypedData }) =>
    account.signTypedData({
      domain: objectionDomain(draft.body.domain.chainId, draft.body.domain.verifyingContract as Hex),
      types: FILE_OBJECTION_TYPES,
      primaryType: 'FileObjection',
      message: { ...draft.body.message, nonce: BigInt(draft.body.message.nonce) },
    })
  const body = { ...filing, statementSalt: draft.body.statementSalt, nonce: draft.body.message.nonce }
  const { client } = connect(rpcUrl, dep.chainId)
  const count = () => client.readContract({ ...registry(), functionName: 'objectionCount' })
  const before = await count()

  // a key that isn't the registered wallet; the right signature presented by another student
  const wrong = await http(
    'POST',
    `${url.campusA}/objections`,
    { ...body, signature: await sign(privateKeyToAccount(generatePrivateKey())) },
    {
      token: token.student(NIM),
    },
  )
  assert.equal(wrong.status, 400)
  const signature = await sign(dimas)
  const other = await http('POST', `${url.campusA}/objections`, { ...body, signature }, { token: token.student('2305110001') })
  assert.equal(other.status, 400, 'the subject is rebuilt from the token NIM, so the signature does not match')
  // staff can't file for a student
  assert.equal((await http('POST', `${url.campusA}/objections`, { ...body, signature }, { token: token.admin() })).status, 403)
  assert.equal(await count(), before, 'nothing reached the chain')

  // the genuine filing goes through once; the same signature again is refused
  const ok = await http('POST', `${url.campusA}/objections`, { ...body, signature }, { token: token.student(NIM) })
  assert.equal(ok.status, 201, JSON.stringify(ok.body))
  const id = ok.body.id as number
  assert.equal((await chainState(id)).stateName, 'FILED')
  assert.equal((await http('POST', `${url.campusA}/objections`, { ...body, signature }, { token: token.student(NIM) })).status, 409)
  // a second open objection on the same grade is refused at the draft
  assert.equal((await http('POST', `${url.campusA}/objections/draft`, filing, { token: token.student(NIM) })).status, 409)

  // a student reads only their own; a dosen reads but can't answer
  const mine = await http('GET', `${url.campusA}/objections`, undefined, { token: token.student('2305110001') })
  assert.deepEqual(mine.body, [])
  assert.equal((await http('GET', `${url.campusA}/objections/${id}`, undefined, { token: token.student('2305110001') })).status, 403)
  const text = 'Nilai tugas sudah kami periksa dan memang belum masuk.'
  assert.equal((await http('POST', `${url.campusA}/objections/${id}/respond`, { text }, { token: token.dosen() })).status, 403)

  // resolve straight from FILED, then nothing more is accepted
  const done = await http('POST', `${url.campusA}/objections/${id}/resolve`, { outcome: 'DITERIMA', text }, { token: token.admin() })
  assert.equal(done.status, 200, JSON.stringify(done.body))
  assert.equal(done.body.state, 'RESOLVED')
  assert.equal(done.body.outcome, 'DITERIMA')
  assert.equal((await http('POST', `${url.campusA}/objections/${id}/respond`, { text }, { token: token.admin() })).status, 409)
  assert.equal(
    (await http('POST', `${url.campusA}/objections/${id}/resolve`, { outcome: 'DITOLAK', text }, { token: token.admin() })).status,
    409,
  )
  const s = await chainState(id)
  assert.equal(s.stateName, 'RESOLVED')
  assert.deepEqual(
    s.trail.map(x => OBJECTION_STATE[x.state]),
    ['FILED', 'RESOLVED'],
  )
})
