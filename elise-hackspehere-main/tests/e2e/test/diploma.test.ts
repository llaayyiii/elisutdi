// Diploma issuance and trustless verification across real services on two real chains:
// SIAKAD yudisium → campus report + PDDikti attestation (SELARAS) → campus-adapter mints the SBT from the agreed
// reports → anchoring-job copies the consortium block hash to the public chain → a verifier checks the holder's
// package with plain chain reads plus a storage proof tied to that anchored hash. The static verifier app does the
// same in headless Chromium: diploma, single-course grade proof and a notarized document.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, type TestContext, test } from 'node:test'
import { createApp as anchoringApp } from '@elise/anchoring-job'
import { createApp as campusApp } from '@elise/campus-adapter'
import {
  type Connection,
  type ConsortiumDeployment,
  connect,
  diplomaSBTAbi,
  documentRegistryAbi,
  type PublicDeployment,
  programIdOf,
  send,
} from '@elise/chain'
import {
  type AnchoredRead,
  type DiplomaPackage,
  decodeDiplomaPackage,
  decodeHolderChallenge,
  encodeDiplomaPackage,
  encodeGradePackage,
  encodeHolderResponse,
  gradePackageFromProof,
  holderTypedData,
  selectDisclosures,
  sha256Hex,
  vcHash,
  verifyDiplomaPackage,
} from '@elise/credentials'
import { readDiplomaLink } from '@elise/credentials/reads'
import { contextPrivateKey } from '@elise/hashing/contexts'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { PREVIOUS_SEMESTER, SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import { credentialSlots, decodeCredential, proveAnchoredStorage } from '@elise/stateproof'
import { keccak256, toHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  ANCHORING_AUDIENCE,
  ATTESTER_AUDIENCE,
  addr,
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
import { buildVerifier, launchBrowser, serveStatic, writeVerifierConfig } from '../src/verifier.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa' }
const SECRET = {
  campus: 'rahasia-layanan-kampus-a-untuk-e2e-0001',
  attester: 'rahasia-layanan-pddikti-untuk-e2e-00003',
  anchoring: 'rahasia-layanan-anchoring-untuk-e2e-0004',
}
const NIM = '2305110002'
// the student's diploma context key, derived from her wallet as the portal does (wave 2A)
const holderAccount = privateKeyToAccount(contextPrivateKey(generatePrivateKey(), 'diploma', programIdOf(KSA)))
const holder = holderAccount.address

let conn: Connection
let dep: ConsortiumDeployment
let pub: PublicDeployment
const rpc = { consortium: '', public: '' }
const url = { siakad: '', feeder: '', campus: '', attester: '', anchoring: '' }
let tokenId = 0

const statusOf = (r: Awaited<ReturnType<typeof verifyDiplomaPackage>>) => Object.fromEntries(r.checks.map(c => [c.id, c.status]))

/** What a verifier page does: decode the link, read the chain, prove the SBT slots at the anchored block, decide. */
async function verifyLink(link: string) {
  const { pkg, reads } = await readDiplomaLink(conn.client, { sbt: dep.sbt, anchor: dep.anchor }, decodeDiplomaPackage(link))
  const slots = Object.values(credentialSlots(BigInt(pkg.tokenId)))
  const proven = await proveAnchoredStorage({
    consortiumRpc: rpc.consortium,
    publicRpc: rpc.public,
    anchorRegistry: pub.anchorRegistry,
    contract: dep.sbt,
    slots,
  })
  const anchored: AnchoredRead = proven.ok
    ? { state: 'proven', blockNumber: proven.blockNumber, ...decodeCredential(proven.values) }
    : { state: 'unavailable', reason: proven.reason }
  return { pkg, proven, anchored, result: await verifyDiplomaPackage(pkg, { ...reads, anchored }) }
}

const holderPackage = async () => {
  const res = await http('GET', `${url.campus}/diplomas/${tokenId}`)
  assert.equal(res.status, 200, JSON.stringify(res.body))
  return res.body as { revoked: { reason: string } | null; package: DiplomaPackage }
}
const anchorNow = async () => (await http('POST', `${url.anchoring}/anchor`)).body as { action: string; blockNumber: number }

before(
  async () => {
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    rpc.consortium = consortium.rpcUrl
    rpc.public = publicChain.rpcUrl
    dep = deployConsortium(consortium.rpcUrl, consortium.chainId)
    pub = deployPublic(publicChain.rpcUrl, publicChain.chainId)
    conn = connect(consortium.rpcUrl, consortium.chainId)

    const tmp = mkdtempSync(join(tmpdir(), 'elise-e2e-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }

    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    url.feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const chain = { rpcUrl: consortium.rpcUrl, chainId: consortium.chainId, deployment: dep, rpcPollMs: 50 }
    url.campus = await listen(
      own(
        campusApp({
          ...chain,
          campusKey: KEYS.campusA,
          programCode: KSA,
          siakadUrl: url.siakad,
          feederUrl: url.feeder,
          feederPassword: PW[KSA],
          dataDir: join(tmp, 'campus-a'),
          campusName: 'Kampus Simulasi A',
          programTitle: 'Sarjana Komputer (S1 Informatika)',
          auth: { secret: SECRET.campus },
        }),
      ).app,
    )
    url.attester = await listen(
      own(
        attesterApp({
          ...chain,
          authorityKey: KEYS.pddikti,
          feederUrl: url.feeder,
          feederPassword: PW.PDDIKTI,
          dataDir: join(tmp, 'attester'),
          auth: { secret: SECRET.attester },
        }),
      ).app,
    )
    grant(url.campus, SECRET.campus, { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    grant(url.attester, SECRET.attester, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    url.anchoring = await listen(
      own(
        anchoringApp({
          anchorKey: KEYS.anchorer,
          consortiumRpcUrl: consortium.rpcUrl,
          publicRpcUrl: publicChain.rpcUrl,
          publicChainId: publicChain.chainId,
          deployment: pub,
          rpcPollMs: 50,
          auth: { secret: SECRET.anchoring },
        }),
      ).app,
    )
    grant(url.anchoring, SECRET.anchoring, { sub: 'pddikti', role: 'pemerintah', aud: ANCHORING_AUDIENCE })
  },
  { timeout: 300_000 },
)

after(cleanup)

test('a. yudisium → both semesters reported and attested → SELARAS → diploma minted from the agreed reports', async () => {
  const grad = await http('POST', `${url.siakad}/graduations`, { program: KSA, semester: SEMESTER, nim: NIM })
  assert.equal(grad.status, 201, JSON.stringify(grad.body))

  // nothing agreed yet: refused before anything is signed
  const early = await http('POST', `${url.campus}/diplomas`, { nim: NIM, holder })
  assert.equal(early.status, 409)
  assert.match(early.body.error, /belum terverifikasi/)

  for (const semester of [PREVIOUS_SEMESTER, SEMESTER]) {
    const rep = await http('POST', `${url.campus}/reports`, { semester })
    assert.equal(rep.status, 201, JSON.stringify(rep.body))
  }
  const attested = (await http('POST', `${url.attester}/process`)).body as { semester: number; action: string }[]
  assert.deepEqual(
    attested.map(x => x.action),
    ['attested', 'attested'],
  )
  assert.deepEqual(
    (await http('POST', `${url.campus}/reveal`)).body.map((x: { action: string }) => x.action),
    ['revealed', 'revealed'],
  )
  for (const semester of [PREVIOUS_SEMESTER, SEMESTER])
    assert.equal((await http('GET', `${url.campus}/status/${semester}`)).body.status, 'SELARAS')

  const res = await http('POST', `${url.campus}/diplomas`, { nim: NIM, holder })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  tokenId = res.body.tokenId
  assert.equal(tokenId, 1)
  const pkg = res.body.package as DiplomaPackage
  assert.deepEqual(
    pkg.disclosures.map(d => `${d.semesterId}:${d.record.courseCode}`),
    ['20242:IF1101', '20242:IF1102', '20251:IF2201', '20251:IF2202', '20251:IF2203'],
  )
  assert.equal(pkg.vc.credentialSubject.achieved.courseCount, 5)
  assert.equal(pkg.vc.credentialSubject.achieved.gpa, grad.body.gpa)
  assert.equal(pkg.vc.credentialSubject.id, `did:ethr:${holder}`)
  assert.equal(pkg.vc.issuer.id, `did:ethr:${addr(KEYS.campusA)}`)

  const sbt = { address: dep.sbt, abi: diplomaSBTAbi } as const
  assert.equal(await conn.client.readContract({ ...sbt, functionName: 'ownerOf', args: [1n] }), holder)
  const cred = await conn.client.readContract({ ...sbt, functionName: 'credential', args: [1n] })
  assert.equal(cred.credentialHash, vcHash(pkg.vc))
  assert.equal(cred.issuer, addr(KEYS.campusA))
  assert.equal(cred.subject, pkg.graduation.record.nimHash)

  const again = await http('POST', `${url.campus}/diplomas`, { nim: NIM, holder })
  assert.equal(again.status, 409)
  assert.match(again.body.error, /sudah punya ijazah aktif \(#1\)/)
})

test('b. anchored → a link revealing 2 courses passes every check, and the SBT storage is proven at the anchored block', async () => {
  // before the anchor: every consortium read passes, but nothing proves the token on the public chain yet
  const early = await verifyLink(
    `https://verifier.elise.example/ijazah#${encodeDiplomaPackage(selectDisclosures((await holderPackage()).package, [1, 3]))}`,
  )
  assert.equal(early.result.valid, true, JSON.stringify(early.result.checks, null, 1))
  assert.equal(early.result.outcome, 'provisional')
  assert.equal(early.result.provisional, true)
  assert.equal(statusOf(early.result).anchored, 'warn')

  const anchored = await anchorNow()
  assert.equal(anchored.action, 'anchored')
  assert.equal(anchored.blockNumber, Number(await conn.client.getBlockNumber()))
  assert.equal((await anchorNow()).action, 'skipped') // consortium did not move

  const { package: full } = await holderPackage()
  const link = `https://verifier.elise.example/ijazah#${encodeDiplomaPackage(selectDisclosures(full, [1, 3]))}`
  const { pkg, proven, anchored: a, result } = await verifyLink(link)
  assert.deepEqual(
    pkg.disclosures.map(d => d.record.courseCode),
    ['IF1102', 'IF2202'],
  )
  // the link leaves out what the chain knows, yet rebuilds the exact signed package
  assert.deepEqual(pkg, selectDisclosures(full, [1, 3]))
  for (const keep of [[], [1, 3], [0, 1, 2, 3, 4]]) {
    const n = `https://verifikasi.elise.go.id/ijazah/#${encodeDiplomaPackage(selectDisclosures(full, keep))}`.length
    assert.ok(n <= 2953, `${keep.length} MK: ${n} karakter, lebih dari satu kode QR`)
  }

  assert.ok(proven.ok, proven.ok ? '' : proven.reason)
  assert.equal(proven.blockNumber, BigInt(anchored.blockNumber))
  const c = decodeCredential(proven.values)
  assert.equal(c.credentialHash, vcHash(pkg.vc).toLowerCase())
  assert.equal(c.owner, holder.toLowerCase())
  assert.equal(c.issuer, addr(KEYS.campusA).toLowerCase())
  assert.equal(c.semesterId, SEMESTER)
  assert.equal(c.sourceRoot, pkg.vc.credentialSubject.elise.sourceRoot.toLowerCase())
  assert.equal(c.subject, pkg.vc.credentialSubject.elise.subject.toLowerCase())
  assert.equal(c.revoked, false)
  // the proven values are exactly what the node stores at that height
  const raw = await Promise.all(
    Object.values(credentialSlots(1n)).map(slot => conn.client.getStorageAt({ address: dep.sbt, slot, blockNumber: proven.blockNumber })),
  )
  assert.deepEqual(
    proven.values,
    raw.map(v => v?.toLowerCase()),
  )

  assert.equal(a.state, 'proven')
  assert.equal(result.valid, true, JSON.stringify(result.checks, null, 1))
  assert.equal(result.outcome, 'valid')
  assert.equal(result.provisional, false)
  assert.deepEqual(statusOf(result), {
    found: 'ok',
    issuer: 'ok',
    issuerCurrent: 'ok',
    credentialHash: 'ok',
    notRevoked: 'ok',
    graduation: 'ok',
    gpa: 'ok',
    sources: 'ok',
    sourcesCurrent: 'ok',
    disclosures: 'ok',
    holder: 'ok',
    anchored: 'ok',
  })
  assert.equal(result.hiddenCourses, 3)
})

test('b2. the static verifier app in headless Chromium: diploma, grade proof, document', async (t: TestContext) => {
  const browser = await launchBrowser()
  if (typeof browser === 'string') return t.skip(`${browser}; pemeriksaan tingkat Node ada di skenario b`)

  const dist = buildVerifier()
  writeVerifierConfig(dist, dep, pub, rpc, {
    [KSA]: { campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' },
    [KSB]: { campus: 'Kampus Simulasi B', prodi: 'S1 Sistem Informasi' },
  })
  const base = await serveStatic(dist)
  const page = await browser.newPage()
  const origins = new Set<string>()
  page.on('request', r => void origins.add(new URL(r.url()).origin))
  const errors: string[] = []
  page.on('pageerror', e => void errors.push(e.message))
  const finalText = async (link: string) => {
    await page.goto(link)
    await page.locator('[data-phase="final"]').waitFor({ timeout: 30_000 })
    return page.locator('main').innerText()
  }

  // diploma: valid, proven at the anchored block, two courses open and three hidden
  const { package: full } = await holderPackage()
  const two = selectDisclosures(full, [1, 3])
  const { proven } = await verifyLink(encodeDiplomaPackage(two))
  assert.ok(proven.ok)
  let text = await finalText(`${base}/ijazah/#${encodeDiplomaPackage(two)}`)
  assert.equal(await page.locator('[data-verdict]').first().getAttribute('data-verdict'), 'ok', text)
  assert.match(text, /This diploma is genuine and valid/)
  assert.match(text, /Proven from the public chain/)
  // the block number is a technical detail, inside the collapsed "Technical details"
  assert.match((await page.locator('[data-check="anchored"]').textContent()) ?? '', new RegExp(`Consortium block #${proven.blockNumber}`))
  assert.match(text, /Kampus Simulasi A · S1 Informatika/)
  assert.match(text, /3 other courses are not revealed/)
  assert.deepEqual(
    await page
      .locator('tr[data-course]')
      .evaluateAll(rows => rows.map(r => `${r.getAttribute('data-course')}:${r.getAttribute('data-ok')}`)),
    ['IF1102:true', 'IF2202:true'],
  )
  for (const key of ['issuer', 'recorded', 'graduation', 'sources', 'holder', 'disclosures', 'anchored'])
    assert.equal(await page.locator(`[data-check="${key}"]`).getAttribute('data-mark'), 'ok', key)

  // confirm the holder: "link only" until the presenter answers the page's request; another key → not confirmed;
  // the student's diploma context key → confirmed
  const holderStep = page.locator('[data-how-step="holder"]')
  assert.equal(await holderStep.getAttribute('data-mark'), 'skip')
  assert.match((await holderStep.textContent()) ?? '', /Holder not confirmed \(link only\)/)
  await page.locator('[data-holder-start]').click()
  const ch = decodeHolderChallenge((await page.locator('[data-holder-challenge]').getAttribute('data-holder-challenge')) ?? '')
  assert.deepEqual([ch.holder, ch.kind, ch.credentialId, ch.chainId, ch.verifier], [holder, 'diploma', tokenId, dep.chainId, base])
  await page.locator('[data-holder-qr]').waitFor()
  const answer = async (by: typeof holderAccount) => {
    await page
      .locator('[data-holder-answer]')
      .fill(encodeHolderResponse({ nonce: ch.nonce, signature: await by.signTypedData(holderTypedData(ch)) }))
    await page.locator('[data-holder-check]').click()
  }
  await answer(privateKeyToAccount(generatePrivateKey()))
  await page.locator('[data-holder-result="failed"][data-reason="wrongSigner"]').waitFor()
  assert.equal(await holderStep.getAttribute('data-mark'), 'fail')
  await answer(holderAccount)
  await page.locator('[data-holder-result="confirmed"]').waitFor()
  assert.equal(await holderStep.getAttribute('data-mark'), 'ok')
  assert.equal((await holderStep.textContent())?.trim(), 'Holder confirmed: the person presenting controls the holder address')
  // the same answer again is refused
  await page.locator('[data-holder-check]').click()
  await page.locator('[data-holder-result="failed"][data-reason="replayed"]').waitFor()

  // ?lang=id shows the same result in Indonesian; the EN toggle switches back and drops the parameter
  text = await finalText(`${base}/ijazah/?lang=id#${encodeDiplomaPackage(two)}`)
  assert.equal(await page.locator('html').getAttribute('lang'), 'id')
  assert.match(text, /Ijazah ini asli dan berlaku/)
  assert.match(text, /3 mata kuliah lain tidak dibuka/)
  assert.match(text, /Ganjil 2025\/2026|Genap 2024\/2025/)
  await page.locator('[data-lang-toggle="en"]').click()
  await page.getByText('This diploma is genuine and valid').waitFor()
  assert.equal(new URL(page.url()).search, '')
  assert.equal(await page.locator('html').getAttribute('lang'), 'en')

  // the same link pasted on the landing page is recognised and opened on the diploma page
  await page.goto(`${base}/`)
  await page.locator('#paste-input').fill(`https://verifikasi.contoh.id/ijazah/#${encodeDiplomaPackage(two)}`)
  await page.getByRole('button', { name: 'Check', exact: true }).click()
  await page.locator('[data-phase="final"]').waitFor({ timeout: 30_000 })
  assert.equal(new URL(page.url()).pathname, '/ijazah/')

  // a changed grade in one disclosure: invalid, and the course row says why
  const forged = structuredClone(two)
  forged.disclosures[0]!.record.letterGrade = 'A'
  forged.disclosures[0]!.record.scoreX100 = 9800
  text = await finalText(`${base}/ijazah/#${encodeDiplomaPackage(forged)}`)
  assert.match(text, /This diploma did not pass the check/)
  assert.equal(await page.locator('[data-check="disclosures"]').getAttribute('data-mark'), 'fail')
  assert.equal(await page.locator('[data-check="recorded"]').getAttribute('data-mark'), 'ok')
  assert.equal(await page.locator('tr[data-course="IF1102"]').getAttribute('data-ok'), 'false')
  assert.equal(await page.locator('[data-claims]').getAttribute('data-claims'), 'verified')

  // a changed name: the campus signature no longer matches, so nothing from the link is shown as a fact
  const renamed = structuredClone(two)
  renamed.vc.credentialSubject.name = 'Nama Palsu Sekali'
  text = await finalText(`${base}/ijazah/#${encodeDiplomaPackage(renamed)}`)
  assert.match(text, /This diploma did not pass the check/)
  assert.equal(await page.locator('[data-claims]').getAttribute('data-claims'), 'unverified')
  assert.match(text, /Not verified/i)
  assert.equal(await page.locator('.holder-name').count(), 0)
  for (const key of ['issuer', 'recorded']) assert.equal(await page.locator(`[data-check="${key}"]`).getAttribute('data-mark'), 'fail', key)
  const holderText = (await page.locator('[data-check="holder"]').textContent()) ?? ''
  assert.doesNotMatch(holderText, /Nama Palsu/)
  assert.match(holderText, new RegExp(holder))
  assert.notEqual(await page.locator('[data-check="disclosures"]').getAttribute('data-mark'), 'ok')

  // single-course grade proof from the campus adapter, then the same proof with a changed grade
  const p = await http('GET', `${url.campus}/proof?semester=${SEMESTER}&nim=${NIM}&course=IF2201`)
  assert.equal(p.status, 200, JSON.stringify(p.body))
  const grade = gradePackageFromProof(p.body, 'Struktur Data')
  text = await finalText(`${base}/nilai/#${encodeGradePackage(grade)}`)
  assert.match(text, /This grade matches the verified report/)
  assert.match(text, /Verified/)
  assert.doesNotMatch(text, /SELARAS|AcademicAnchor/)
  assert.match(text, /Odd 2025\/2026/)
  // grade proofs carry no holder address: the verifier says so instead of offering a holder check
  assert.match(text, /Grade proofs aren't tied to a holder/)
  assert.equal(await page.locator('[data-holder-start]').count(), 0)
  text = await finalText(
    `${base}/nilai/#${encodeGradePackage({ ...grade, record: { ...grade.record, letterGrade: 'A', scoreX100: 9900 } })}`,
  )
  assert.match(text, /This grade could not be proven/)

  // a document both programs recorded (flagged), and a re-saved copy that matches nothing
  const sk = new TextEncoder().encode('SK Yudisium Kampus Simulasi A No. 12/2026, semester 20251')
  const sha = await sha256Hex(sk)
  const documents = { address: dep.documents, abi: documentRegistryAbi } as const
  await send(conn, privateKeyToAccount(KEYS.campusA), {
    ...documents,
    functionName: 'record',
    args: [programIdOf(KSA), sha, 2, keccak256(toHex('yudisium:20251'))],
  })
  await send(conn, privateKeyToAccount(KEYS.campusB), {
    ...documents,
    functionName: 'record',
    args: [programIdOf(KSB), sha, 5, keccak256(toHex('salinan'))],
  })
  const upload = async (name: string, bytes: Uint8Array) => {
    await page.goto(`${base}/dokumen/`)
    await page.locator('[data-testid="document-input"]').setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) })
    await page.locator('[data-phase="final"]').waitFor({ timeout: 30_000 })
    return { text: await page.locator('main').innerText(), outcome: await page.locator('[data-outcome]').getAttribute('data-outcome') }
  }
  let doc = await upload('sk-yudisium.pdf', sk)
  // recorded after the last anchor: valid on the ELISE network, awaiting the anchor; then proven at the anchored block
  assert.equal(doc.outcome, 'valid', doc.text)
  assert.match(doc.text, /Verified — awaiting anchor/)
  assert.equal((await anchorNow()).action, 'anchored')
  doc = await upload('sk-yudisium.pdf', sk)
  assert.equal(doc.outcome, 'valid', doc.text)
  assert.match(doc.text, /This document is recorded and valid/)
  assert.match(doc.text, /How this was checked[\s\S]*State proof \(eth_getProof\) at consortium block #\d+/)
  assert.match(doc.text, /more than one programme/)
  assert.match(
    doc.text,
    /Kampus Simulasi A · S1 Informatika[\s\S]*Graduation decree \(SK yudisium\)[\s\S]*Kampus Simulasi B · S1 Sistem Informasi[\s\S]*Other document/,
  )
  // the file's SHA-256 is a technical detail: in the collapsed section, not in the main text
  assert.doesNotMatch(doc.text, new RegExp(sha))
  assert.match((await page.locator('main').textContent()) ?? '', new RegExp(sha))
  doc = await upload('sk-yudisium-disimpan-ulang.pdf', Uint8Array.from([...sk, 0x0a]))
  assert.equal(doc.outcome, 'notFound')
  assert.match(doc.text, /This file is not recorded/)

  // nothing but the static host and the two chains was contacted, and the page threw nothing
  assert.deepEqual([...origins].sort(), [base, rpc.consortium, rpc.public].sort())
  assert.deepEqual(errors, [])
})

test('c. tampering: a changed grade in a disclosure, a changed GPA in the VC', async () => {
  const { package: full } = await holderPackage()
  const two = selectDisclosures(full, [0, 2])

  const grade = structuredClone(two)
  grade.disclosures[1]!.record.letterGrade = 'A'
  grade.disclosures[1]!.record.scoreX100 = 9500
  let r = (await verifyLink(encodeDiplomaPackage(grade))).result
  assert.equal(r.valid, false)
  assert.equal(statusOf(r).disclosures, 'fail')
  assert.deepEqual(
    r.disclosures.map(d => d.ok),
    [true, false],
  )
  assert.equal(statusOf(r).credentialHash, 'ok') // the VC itself is untouched

  const gpa = structuredClone(two)
  gpa.vc.credentialSubject.achieved.gpa = '3.99'
  r = (await verifyLink(encodeDiplomaPackage(gpa))).result
  assert.equal(r.valid, false)
  for (const id of ['credentialHash', 'issuer', 'gpa', 'anchored']) assert.equal(statusOf(r)[id], 'fail', id)
})

test('d. refused: yudisium missing from the agreed report; SIAKAD edited after agreement; bad holder', async () => {
  const late = await http('POST', `${url.siakad}/graduations`, { program: KSA, semester: SEMESTER, nim: '2305110003' })
  assert.equal(late.status, 201)
  const res = await http('POST', `${url.campus}/diplomas`, { nim: '2305110003', holder: privateKeyToAccount(generatePrivateKey()).address })
  assert.equal(res.status, 409)
  assert.match(res.body.error, /Yudisium 2305110003 belum ada di laporan semester 20251 yang disepakati/)

  await http('POST', `${url.siakad}/grades`, {
    program: KSA,
    semester: PREVIOUS_SEMESTER,
    nim: '2305110001',
    courseCode: 'IF1101',
    score: 95,
  })
  const edited = await http('POST', `${url.campus}/diplomas`, {
    nim: '2305110001',
    holder: privateKeyToAccount(generatePrivateKey()).address,
  })
  assert.equal(edited.status, 409)
  assert.match(edited.body.error, /semester 20242 berbeda dengan laporan yang disepakati/)

  assert.equal((await http('POST', `${url.campus}/diplomas`, { nim: '2305110003', holder: '0x1234' })).status, 400)
  assert.equal((await http('GET', `${url.campus}/diplomas/2`)).status, 404)
  assert.equal(Number(await conn.client.readContract({ address: dep.sbt, abi: diplomaSBTAbi, functionName: 'totalMinted' })), 1)
})

test('e. revoke → the verifier shows it revoked, and the next anchor proves the revocation too', async () => {
  assert.equal((await http('POST', `${url.campus}/diplomas/${tokenId}/revoke`, {})).status, 400)
  const reason = 'Pembatalan yudisium oleh senat'
  const rev = await http('POST', `${url.campus}/diplomas/${tokenId}/revoke`, { reason })
  assert.equal(rev.status, 200, JSON.stringify(rev.body))
  assert.equal(rev.body.reasonHash, keccak256(toHex(reason)))
  assert.equal((await http('POST', `${url.campus}/diplomas/${tokenId}/revoke`, { reason })).status, 409)

  const held = await holderPackage()
  assert.equal(held.revoked?.reason, reason)
  const link = encodeDiplomaPackage(selectDisclosures(held.package, [0, 4]))

  // the anchor still predates the revocation: chain reads already show it, the proof still shows the old state
  let { result, anchored } = await verifyLink(link)
  assert.equal(result.valid, false)
  assert.equal(statusOf(result).notRevoked, 'fail')
  assert.match(result.checks.find(c => c.id === 'notRevoked')!.detail, new RegExp(keccak256(toHex(reason))))
  assert.equal(anchored.state === 'proven' && anchored.revoked, false)
  assert.deepEqual(
    result.checks.filter(c => c.status !== 'ok').map(c => c.id),
    ['notRevoked'],
  )

  assert.equal((await anchorNow()).action, 'anchored')
  ;({ result, anchored } = await verifyLink(link))
  assert.equal(anchored.state === 'proven' && anchored.revoked, true)
  assert.equal(result.valid, false)
  assert.equal(statusOf(result).notRevoked, 'fail')
  assert.equal(statusOf(result).anchored, 'ok')
})
