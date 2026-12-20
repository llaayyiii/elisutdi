// NIK binding in a real browser against a real chain: Siti's demo wallet (in the browser) signs EIP-712 SetAttribute,
// with the key of her DID-only address derived from it, over
// a salted NIK commitment, the identity relayer checks NIK + name + birth date with mock Dukcapil and relays it to
// EthereumDIDRegistry. A NIK Dukcapil doesn't match is refused before the chain. Her DID page shows the binding, the
// government sees one verified student in KSA (no NIK anywhere), and she revokes it with another signature.

import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { type ConsortiumDeployment, connect, ethereumDIDRegistryAbi } from '@elise/chain'
import { NIK_ATTRIBUTE } from '@elise/hashing'
import { createApp as relayerApp } from '@elise/identity-relayer'
import { studentKey } from '@elise/local'
import { DEMO_RESIDENTS, createApp as dukcapilApp } from '@elise/mock-dukcapil'
import type { Browser, Page } from 'playwright-core'
import { getAbiItem, type Hex } from 'viem'
import { addr, cleanup, deployConsortium, KEYS, KSA, listen, onCleanup, startAnvil } from '../src/harness.ts'
import { buildPortal, startPortal } from '../src/portal.ts'
import { launchBrowser } from '../src/verifier.ts'

const SECRET = 'rahasia-portal-identity-relayer-e2e-000001'
const DUKCAPIL_KEY = 'kunci-klien-dukcapil-e2e-0001'
const DEMO_PASSWORD = 'sandi-demo-e2e-identitas-2026'
// her DID is her DID-only address, derived from her demo wallet; never the wallet itself
const SITI = {
  login: '2305110002',
  wallet: '0x2546BcD3c84621e976D8185a91A922aE77ECEc30' as Hex,
  did: addr(studentKey('2305110002', 'did')),
}
const resident = DEMO_RESIDENTS.find(r => r.name === 'Siti Rahmawati')!
const SHOTS = process.env.ELISE_SHOTS_DIR

let browser: Browser | string
let web = ''
let portalLog: () => string = () => ''
let tmp = ''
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
    dep = deployConsortium(consortium.rpcUrl, consortium.chainId)
    tmp = mkdtempSync(join(tmpdir(), 'elise-identitas-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const depFile = join(tmp, 'consortium.json')
    writeFileSync(depFile, JSON.stringify(dep))

    const dukcapil = await listen(dukcapilApp({ clients: { 'identity-relayer': DUKCAPIL_KEY } }).app)
    const relayer = relayerApp({
      relayerKey: KEYS.relayer,
      rpcUrl: consortium.rpcUrl,
      chainId: consortium.chainId,
      deployment: dep,
      rpcPollMs: 50,
      dukcapil: { url: dukcapil, apiKey: DUKCAPIL_KEY },
      dataDir: join(tmp, 'relayer'),
      auth: { secret: SECRET },
    })
    onCleanup(() => relayer.close())
    const identity = await listen(relayer.app)

    buildPortal()
    const portal = await startPortal({
      ELISE_SESSION_SECRET: 'rahasia-sesi-portal-identitas-e2e-00000000',
      ELISE_DATA_DIR: join(tmp, 'portal'),
      ELISE_DEMO: '1',
      ELISE_DEMO_PASSWORD: DEMO_PASSWORD,
      ELISE_COOKIE_SECURE: '0',
      IDENTITY_RELAYER_URL: identity,
      IDENTITY_RELAYER_SECRET: SECRET,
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
  const ctx = await (browser as Browser).newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' })
  onCleanup(() => ctx.close())
  const page = await ctx.newPage()
  page.setDefaultTimeout(30_000)
  page.on('dialog', d => void d.accept())
  await page.goto(`${web}/masuk`)
  await page.locator('#login').fill(login)
  await page.locator('#password').fill(DEMO_PASSWORD)
  await page.locator('form[data-form="masuk"] button[type="submit"]').click()
  await page.waitForURL(`${web}/beranda`)
  return page
}

/** Clicks a form's submit; returns when the form is gone (its action succeeded and the page moved on) or shows a result. */
async function press(page: Page, form: string, want: 'ok' | 'error') {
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

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })
}

/** Siti's NIK attribute events on-chain: value, validTo and who sent each transaction. */
async function nikEvents() {
  const { client } = connect(rpcUrl, chainId)
  const logs = await client.getLogs({
    address: dep.did,
    event: getAbiItem({ abi: ethereumDIDRegistryAbi, name: 'DIDAttributeChanged' }),
    args: { identity: SITI.did },
    fromBlock: 0n,
  })
  return Promise.all(
    logs
      .filter(l => l.args.name === NIK_ATTRIBUTE)
      .map(async l => ({
        value: l.args.value as Hex,
        validTo: Number(l.args.validTo),
        from: (await client.getTransaction({ hash: l.transactionHash })).from,
      })),
  )
}

test('student binds NIK with the browser wallet; DID shows it; government sees counts only; revoke works', {
  timeout: 600_000,
}, async (t: TestContext) => {
  if (typeof browser === 'string') return t.skip(browser)

  const siti = await signIn(SITI.login)
  await siti.goto(`${web}/mahasiswa/identitas`)
  assert.equal(await siti.locator('[data-did]').getAttribute('data-did'), `did:ethr:${SITI.did}`)
  assert.notEqual(SITI.did.toLowerCase(), SITI.wallet.toLowerCase())
  // the separate addresses: one note, and each context's address in the technical details
  const separate = siti.locator('[data-section="alamat-terpisah"]')
  assert.match(await separate.innerText(), /each use a separate address, so they can’t be linked to each other on the ELISE network/)
  await separate.locator('summary').click()
  assert.equal(await separate.locator('[data-context-address="did"]').innerText(), SITI.did)
  const shown = await separate.locator('[data-context-address]').allInnerTexts()
  assert.equal(new Set([...shown, SITI.wallet]).size, 7, 'six context addresses, none of them the wallet')
  assert.match(await siti.locator('[data-section="did"]').innerText(), /NIK not bound/)
  // the demo wallet: the dev key of her account, already registered on it
  await siti.locator('[data-wallet="import-dev"]').first().click()
  await siti.locator('[data-wallet-state="registered"]').waitFor()

  // a birth date Dukcapil doesn't have for this NIK: refused, nothing on-chain
  await siti.locator('#nik').fill(resident.nik)
  await siti.locator('#birthDate').fill('2005-03-15')
  const refused = await press(siti, 'ikat-nik', 'error')
  assert.match(refused, /tidak cocok dengan data kependudukan/)
  assert.deepEqual(await nikEvents(), [])

  // the right data: signed in the browser, relayed → active, verified by Dukcapil
  await siti.reload() // a fresh form, without the previous answer
  await siti.locator('[data-wallet-state="registered"]').waitFor()
  await siti.locator('#nik').fill(resident.nik)
  await siti.locator('#birthDate').fill(resident.birthDate)
  await siti.locator('form[data-form="ikat-nik"] button[type="submit"]:not([disabled])').waitFor()
  await shot(siti, 'mahasiswa-identitas-form')
  await press(siti, 'ikat-nik', 'ok')
  await siti.goto(`${web}/mahasiswa/identitas`)
  await siti.locator('[data-binding="active"]').waitFor()
  assert.match(await siti.locator('[data-binding="active"]').innerText(), /matches Dukcapil’s records/)
  assert.match(await siti.locator('[data-section="did"]').innerText(), /NIK verified by Dukcapil/)
  await siti.locator('[data-identity-package="present"]').waitFor()
  assert.doesNotMatch(await siti.locator('main').innerText(), new RegExp(resident.nik), 'the page does not show the NIK')
  await shot(siti, 'mahasiswa-identitas-terikat')

  // on-chain: one binding, a 32-byte commitment (not the NIK), relayed by the relayer key, still valid
  let events = await nikEvents()
  assert.equal(events.length, 1)
  assert.match(events[0]!.value, /^0x[0-9a-f]{64}$/)
  assert.ok(!events[0]!.value.includes(resident.nik))
  assert.equal(events[0]!.from.toLowerCase(), addr(KEYS.relayer).toLowerCase())
  assert.ok(events[0]!.validTo > Date.now() / 1000)
  // the relayer keeps no NIK at rest, and the portal database has none either
  for (const dir of ['relayer', 'portal'])
    for (const f of readdirSync(join(tmp, dir)))
      assert.equal(readFileSync(join(tmp, dir, f)).includes(Buffer.from(resident.nik)), false, `${dir}/${f}`)

  // government: one verified student in KSA, no NIK or wallet on the page
  const gov = await signIn('pddikti')
  await gov.goto(`${web}/pemerintah/identitas`)
  assert.equal(await gov.locator('[data-stat="aktif"]').innerText(), '1')
  const govText = await gov.locator('main').innerText()
  assert.match(govText, new RegExp(`${KSA.split('/')[0]}`))
  assert.doesNotMatch(govText, new RegExp(`${resident.nik}|${SITI.wallet}|${SITI.did}`, 'i'))
  await shot(gov, 'pemerintah-identitas')

  // revoke: another signature from her wallet → validTo 0 on-chain, the page says revoked, the count drops
  await press(siti, 'cabut-nik', 'ok')
  await siti.goto(`${web}/mahasiswa/identitas`)
  await siti.locator('[data-binding="revoked"]').waitFor()
  events = await nikEvents()
  assert.deepEqual(
    events.map(e => e.validTo),
    [events[0]!.validTo, 0],
  )
  assert.equal(events[1]!.value, events[0]!.value)
  await siti.locator('form[data-form="ikat-nik"]').waitFor()
  await gov.reload()
  assert.equal(await gov.locator('[data-stat="aktif"]').innerText(), '0')
})
