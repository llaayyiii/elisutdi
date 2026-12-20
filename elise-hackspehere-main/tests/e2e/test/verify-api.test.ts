// The employer verification API on real chains: a diploma minted from agreed reports and a KTM that is then revoked,
// both anchored to the public chain, checked by services/verify-api over HTTP with an API key the superadmin issued.
// Valid diploma → valid (proven at the anchored block); tampered → invalid; revoked KTM → DICABUT / Revoked; a KTM newer
// than the last anchor → provisional (MENUNGGU_ANCHOR) until the next anchor; a bad key → 401; over the key's per-minute
// budget → 429. The request log never holds a package. "Who checked my credentials":
// a check with a purpose reaches the holder (ids read from the campus as that student, as the portal does) and nobody
// else; a flag shows on the superadmin's key list; the database holds no package, name or NIM. Holder proof: the API
// issues a challenge for the diploma, Siti signs it with her diploma context key → confirmed (and logged so); her card
// key or anyone else's → not confirmed.

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createApp as anchoringApp } from '@elise/anchoring-job'
import { createApp as campusApp } from '@elise/campus-adapter'
import { type ConsortiumDeployment, type PublicDeployment, programIdOf } from '@elise/chain'
import {
  type CardHolderPackage,
  DEFAULT_REVEALED,
  type DiplomaPackage,
  decodeHolderChallenge,
  encodeCardPackage,
  encodeDiplomaPackage,
  encodeHolderResponse,
  holderTypedData,
  selectDisclosures,
  shareCard,
} from '@elise/credentials'
import { contextPrivateKey } from '@elise/hashing/contexts'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { PREVIOUS_SEMESTER, SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import { campusAudience as campusAud, signServiceToken, VERIFY_API_AUDIENCE } from '@elise/service-auth'
import { createApp as verifyApiApp } from '@elise/verify-api'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  ANCHORING_AUDIENCE,
  ATTESTER_AUDIENCE,
  campusAudience,
  cleanup,
  deployConsortium,
  deployPublic,
  grant,
  http,
  KEYS,
  KSA,
  listen,
  onCleanup,
  startAnvil,
} from '../src/harness.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa' }
const SECRET = {
  campus: 'rahasia-layanan-kampus-a-verify-api-e2e-01',
  attester: 'rahasia-layanan-pddikti-verify-api-e2e-002',
  anchoring: 'rahasia-layanan-anchoring-verify-api-e2e-3',
  verifyApi: 'rahasia-layanan-verify-api-untuk-e2e-00004',
}
const GRADUATE = '2305110002' // Siti
const STUDENT = '2305110003' // Dimas, aktif
const wallet = () => privateKeyToAccount(generatePrivateKey()).address
// Siti's wallet seed in the browser and the per-context keys it derives (as the portal's demo wallet does)
const SITI_SEED = generatePrivateKey()
const sitiKey = (context: 'diploma' | 'card') => privateKeyToAccount(contextPrivateKey(SITI_SEED, context, programIdOf(KSA)))

const url = { campus: '', attester: '', anchoring: '', api: '' }
let diplomaLink = ''
let tamperedLink = ''
let revokedCardLink = ''
let apiKey = ''
let apiData = ''

const superadmin = () =>
  `Bearer ${signServiceToken(SECRET.verifyApi, { sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'], aud: VERIFY_API_AUDIENCE })}`
const lldikti = () => `Bearer ${signServiceToken(SECRET.verifyApi, { sub: 'lldikti', role: 'pemerintah', aud: VERIFY_API_AUDIENCE })}`
const api = (path: string, body: unknown, auth: string | null = `Bearer ${apiKey}`) =>
  fetch(`${url.api}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify(body),
  })

before(
  async () => {
    const consortium = await startAnvil()
    const publicChain = await startAnvil(845320 + Math.floor(Math.random() * 1000))
    const dep: ConsortiumDeployment = deployConsortium(consortium.rpcUrl, consortium.chainId)
    const pub: PublicDeployment = deployPublic(publicChain.rpcUrl, publicChain.chainId)
    const tmp = mkdtempSync(join(tmpdir(), 'elise-verify-api-'))
    apiData = join(tmp, 'verify-api')
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }
    const siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = `${await listen(own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)) })).app)}/ws/live2.php`
    const chain = { rpcUrl: consortium.rpcUrl, chainId: consortium.chainId, deployment: dep, rpcPollMs: 50 }
    url.campus = await listen(
      own(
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
          auth: { secret: SECRET.campus },
        }),
      ).app,
    )
    url.attester = await listen(
      own(
        attesterApp({
          ...chain,
          authorityKey: KEYS.pddikti,
          feederUrl: feeder,
          feederPassword: PW.PDDIKTI,
          dataDir: join(tmp, 'attester'),
          auth: { secret: SECRET.attester },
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
          auth: { secret: SECRET.anchoring },
        }),
      ).app,
    )
    grant(url.campus, SECRET.campus, { sub: 'admin.ksa', role: 'admin', program: KSA, aud: campusAudience(KSA) })
    grant(url.attester, SECRET.attester, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
    grant(url.anchoring, SECRET.anchoring, { sub: 'pddikti', role: 'pemerintah', aud: ANCHORING_AUDIENCE })

    // the story: yudisium, two agreed semesters, a diploma; a KTM that is then revoked; one anchor after all of it
    assert.equal((await http('POST', `${siakad}/graduations`, { program: KSA, semester: SEMESTER, nim: GRADUATE })).status, 201)
    for (const semester of [PREVIOUS_SEMESTER, SEMESTER])
      assert.equal((await http('POST', `${url.campus}/reports`, { semester })).status, 201)
    await http('POST', `${url.attester}/process`)
    await http('POST', `${url.campus}/reveal`)
    for (const semester of [PREVIOUS_SEMESTER, SEMESTER])
      assert.equal((await http('GET', `${url.campus}/status/${semester}`)).body.status, 'SELARAS')
    const minted = await http('POST', `${url.campus}/diplomas`, { nim: GRADUATE, holder: sitiKey('diploma').address })
    assert.equal(minted.status, 201, JSON.stringify(minted.body))
    const full = minted.body.package as DiplomaPackage
    const two = selectDisclosures(full, [0, 2])
    diplomaLink = `https://verifikasi.elise.example/ijazah/#${encodeDiplomaPackage(two)}`
    const tampered = structuredClone(two)
    tampered.disclosures[1]!.record.letterGrade = 'A'
    tampered.disclosures[1]!.record.scoreX100 = 9500
    tamperedLink = encodeDiplomaPackage(tampered)

    const card = await http('POST', `${url.campus}/cards`, { nim: STUDENT, holder: wallet() })
    assert.equal(card.status, 201, JSON.stringify(card.body))
    const revoke = await http('POST', `${url.campus}/cards/${card.body.cardId}/revoke`, { reason: 'Mengundurkan diri (uji e2e)' })
    assert.equal(revoke.status, 200, JSON.stringify(revoke.body))
    revokedCardLink = `https://verifikasi.elise.example/ktm/#${encodeCardPackage(shareCard(card.body.package as CardHolderPackage, DEFAULT_REVEALED))}`
    assert.equal((await http('POST', `${url.anchoring}/anchor`)).body.action, 'anchored')

    url.api = await listen(
      own(
        verifyApiApp({
          auth: { secret: SECRET.verifyApi },
          dataDir: apiData,
          perMinute: 6,
          consortiumRpc: consortium.rpcUrl,
          consortiumChainId: consortium.chainId,
          publicRpc: publicChain.rpcUrl,
          publicChainId: publicChain.chainId,
          deployment: dep,
          publicDeployment: pub,
          programs: [{ code: KSA, campus: 'Kampus Simulasi A', prodi: 'S1 Informatika' }],
        }),
      ).app,
    )
    const issued = await fetch(`${url.api}/admin/keys`, {
      method: 'POST',
      headers: { authorization: superadmin(), 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'HR PT Uji E2E' }),
    })
    assert.equal(issued.status, 201)
    apiKey = ((await issued.json()) as { key: string }).key
  },
  { timeout: 300_000 },
)

after(cleanup)

test('a valid diploma link → valid, proven at the anchored block, with the verified claims', async () => {
  const res = await api('/v1/verify', { package: diplomaLink })
  assert.equal(res.status, 200)
  const { result } = (await res.json()) as { result: any }
  assert.equal(result.kind, 'ijazah')
  assert.equal(result.outcome, 'valid', JSON.stringify(result.checks, null, 1))
  assert.equal(result.valid, true)
  assert.equal(result.provisional, false)
  assert.equal(result.assurance, 'anchored')
  assert.equal(result.status.en, 'Valid')
  assert.equal(result.anchored.state, 'proven')
  assert.ok(result.checks.every((c: { status: string }) => c.status === 'ok'))
  assert.equal(result.issuer.campus, 'Kampus Simulasi A')
  assert.equal(result.subject.name, 'Siti Rahmawati')
  assert.equal(result.disclosures.length, 2)
})

test('a tampered diploma → invalid; a revoked KTM → DICABUT / Revoked (in a batch, with an unreadable entry)', async () => {
  const res = await api('/v1/verify/batch', { packages: [tamperedLink, revokedCardLink, 'bukan tautan bukti'] })
  assert.equal(res.status, 200)
  const { results } = (await res.json()) as { results: any[] }
  const [tampered, card, junk] = results
  assert.equal(tampered.result.outcome, 'invalid')
  assert.equal(tampered.result.valid, false)
  assert.equal(tampered.result.subject.name, 'Siti Rahmawati', 'the signed content itself is intact; only a disclosure was changed')
  assert.equal(tampered.result.checks.find((c: { id: string }) => c.id === 'disclosures').status, 'fail')
  assert.equal(card.result.kind, 'ktm')
  assert.equal(card.result.status.code, 'DICABUT')
  assert.equal(card.result.status.en, 'Revoked')
  assert.equal(card.result.valid, false)
  assert.ok(card.result.revokedAt)
  assert.equal(junk.status, 422)
})

test('a bad or revoked key → 401; over the per-minute budget → 429; the log holds no package', async () => {
  assert.equal((await api('/v1/verify', { package: diplomaLink }, null)).status, 401)
  // one character off (never the same character: a key ending in "A" would stay itself, 1 run in 64)
  const wrongKey = `${apiKey.slice(0, -1)}${apiKey.endsWith('A') ? 'B' : 'A'}`
  assert.notEqual(wrongKey, apiKey)
  assert.equal((await api('/v1/verify', { package: diplomaLink }, `Bearer ${wrongKey}`)).status, 401)
  // 1 + 3 of 6 used: a batch of 3 is over
  const limited = await api('/v1/verify/batch', { packages: [diplomaLink, diplomaLink, diplomaLink] })
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers.get('retry-after')) > 0)

  const keys = (await (await fetch(`${url.api}/admin/keys`, { headers: { authorization: lldikti() } })).json()) as any[]
  assert.deepEqual(keys[0].usage, { requests: 2, packages: 4, limited: 1 })
  const log = await (await fetch(`${url.api}/admin/requests`, { headers: { authorization: lldikti() } })).text()
  assert.match(log, /ijazah:valid/)
  assert.match(log, /ktm:dicabut/)
  for (const link of [diplomaLink, tamperedLink, revokedCardLink]) assert.equal(log.includes(link.split('#').at(-1)!.slice(0, 32)), false)
  assert.doesNotMatch(log, /Siti|2305110002/)

  const id = keys[0].id
  await fetch(`${url.api}/admin/keys/${id}/revoke`, { method: 'POST', headers: { authorization: superadmin() } })
  assert.equal((await api('/v1/verify', { package: diplomaLink })).status, 401)
})

/** The portal's path for a student: their own diplomas and KTMs as the campus lists them to that student. */
async function ownCredentials(nim: string) {
  const token = `Bearer ${signServiceToken(SECRET.campus, { sub: nim, role: 'mahasiswa', program: KSA, nim, aud: campusAud(KSA) })}`
  const get = async (path: string) => {
    const res = await fetch(`${url.campus}${path}`, { headers: { authorization: token } })
    assert.equal(res.status, 200, path)
    return (await res.json()) as { tokenId?: number; cardId?: number; nim: string }[]
  }
  const [diplomas, cards] = await Promise.all([get('/diplomas'), get('/cards')])
  assert.ok([...diplomas, ...cards].every(x => x.nim === nim))
  return [...diplomas.map(d => ({ kind: 'ijazah', id: d.tokenId as number })), ...cards.map(c => ({ kind: 'ktm', id: c.cardId as number }))]
}
const asStudent = (nim: string) =>
  `Bearer ${signServiceToken(SECRET.verifyApi, { sub: nim, role: 'mahasiswa', program: KSA, nim, aud: VERIFY_API_AUDIENCE })}`
const access = (path: string, nim: string, body: unknown) =>
  fetch(`${url.api}${path}`, {
    method: 'POST',
    headers: { authorization: asStudent(nim), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

test('who checked my credentials: the holder sees the check with its purpose, another student does not; a flag reaches the key list', async () => {
  const issued = await fetch(`${url.api}/admin/keys`, {
    method: 'POST',
    headers: { authorization: superadmin(), 'content-type': 'application/json' },
    body: JSON.stringify({ label: 'PT Data Nusantara (uji)' }),
  })
  const hr = ((await issued.json()) as { key: string }).key
  const checked = await api('/v1/verify', { package: diplomaLink, purpose: ' Hiring: Junior Data Analyst ' }, `Bearer ${hr}`)
  assert.equal(checked.status, 200)

  const siti = await ownCredentials(GRADUATE)
  assert.ok(siti.some(c => c.kind === 'ijazah'))
  const mine = (await (await access('/access/entries', GRADUATE, { credentials: siti })).json()) as { entries: any[] }
  const latest = mine.entries[0]
  assert.equal(latest.organisation, 'PT Data Nusantara (uji)')
  assert.equal(latest.purpose, 'Hiring: Junior Data Analyst')
  assert.equal(latest.credential.kind, 'ijazah')
  assert.deepEqual(latest.disclosed, ['name', 'degree', 'institution', 'graduationSemester', 'gpa', 'credits', 'courses'])
  assert.equal(latest.result.valid, true)
  assert.equal(latest.result.status.en, 'Valid')
  // the earlier checks of her diploma by the first key, without a purpose (the tampered link too: it names her diploma)
  const earlier = mine.entries.filter(e => e.organisation === 'HR PT Uji E2E')
  assert.ok(earlier.length >= 2 && earlier.every(e => e.purpose === null && e.credential.kind === 'ijazah'))
  assert.ok(earlier.some(e => e.result.outcome === 'invalid'))

  // Dimas: only his (revoked) KTM, checked in the batch; nothing of Siti's
  const dimas = await ownCredentials(STUDENT)
  assert.deepEqual(
    dimas.map(c => c.kind),
    ['ktm'],
  )
  const his = (await (await access('/access/entries', STUDENT, { credentials: dimas })).json()) as { entries: any[] }
  assert.ok(his.entries.length >= 1)
  assert.ok(his.entries.every(e => e.credential.kind === 'ktm' && e.organisation !== 'PT Data Nusantara (uji)'))
  assert.equal(his.entries[0].result.status.code, 'DICABUT')
  assert.ok(his.entries[0].disclosed.includes('name') && !his.entries[0].disclosed.includes('nim'))
  assert.equal((await access(`/access/entries/${latest.id}/flag`, STUDENT, { credentials: dimas, reason: 'not-applied' })).status, 404)

  const flagged = await access(`/access/entries/${latest.id}/flag`, GRADUATE, { credentials: siti, reason: 'not-applied' })
  assert.equal(flagged.status, 200)
  const keys = (await (await fetch(`${url.api}/admin/keys`, { headers: { authorization: superadmin() } })).json()) as any[]
  const k = keys.find(x => x.label === 'PT Data Nusantara (uji)')
  assert.equal(k.flags.count, 1)
  assert.equal(k.flags.latest.reason, 'not-applied')
  assert.doesNotMatch(JSON.stringify(keys), /Siti|2305110002|2305110003/)

  // nothing on disk names a student or holds a package
  const files = ['verify-api.db', 'verify-api.db-wal'].map(f => join(apiData, f)).filter(f => existsSync(f))
  const disk = files.map(f => readFileSync(f).toString('latin1')).join('')
  assert.match(disk, /Junior Data Analyst/)
  for (const leak of [
    'Siti',
    GRADUATE,
    STUDENT,
    diplomaLink.split('#').at(-1)!.slice(0, 32),
    revokedCardLink.split('#').at(-1)!.slice(0, 32),
  ])
    assert.equal(disk.includes(leak), false, leak)
})

test('a KTM issued after the last anchor → valid but provisional (awaiting anchor); the next anchor proves it', async () => {
  const issued = await fetch(`${url.api}/admin/keys`, {
    method: 'POST',
    headers: { authorization: superadmin(), 'content-type': 'application/json' },
    body: JSON.stringify({ label: 'HR anchor (uji)' }),
  })
  const key = `Bearer ${((await issued.json()) as { key: string }).key}`
  const card = await http('POST', `${url.campus}/cards`, { nim: STUDENT, holder: wallet() })
  assert.equal(card.status, 201, JSON.stringify(card.body))
  const link = `https://verifikasi.elise.example/ktm/#${encodeCardPackage(shareCard(card.body.package as CardHolderPackage, DEFAULT_REVEALED))}`
  const check = async () => {
    const res = await api('/v1/verify', { package: link }, key)
    assert.equal(res.status, 200)
    return ((await res.json()) as { result: any }).result
  }

  let r = await check()
  assert.equal(r.outcome, 'aktif', JSON.stringify(r.checks, null, 1))
  assert.equal(r.valid, true)
  assert.equal(r.provisional, true)
  assert.equal(r.assurance, 'consortium')
  assert.deepEqual(r.status, { code: 'MENUNGGU_ANCHOR', label: 'Terverifikasi — menunggu anchor', en: 'Verified — awaiting anchor' })
  assert.equal(r.checks.find((c: { id: string }) => c.id === 'anchored').status, 'warn')

  assert.equal((await http('POST', `${url.anchoring}/anchor`)).body.action, 'anchored')
  r = await check()
  assert.equal(r.provisional, false)
  assert.equal(r.assurance, 'anchored')
  assert.equal(r.status.code, 'AKTIF')
})

test('holder proof: Siti signs the API challenge with her diploma key → confirmed; her card key → not; the log shows it', async () => {
  const issued = await fetch(`${url.api}/admin/keys`, {
    method: 'POST',
    headers: { authorization: superadmin(), 'content-type': 'application/json' },
    body: JSON.stringify({ label: 'PT Holder Check (uji)' }),
  })
  const key = `Bearer ${((await issued.json()) as { key: string }).key}`
  const challenge = async () => {
    const res = await api('/v1/holder/challenge', { package: diplomaLink }, key)
    assert.equal(res.status, 200)
    return (await res.json()) as { challenge: string; holder: string; kind: string; verifier: string }
  }
  const verify = async (body: Record<string, unknown>) => {
    const res = await api('/v1/verify', { package: diplomaLink, ...body }, key)
    assert.equal(res.status, 200)
    return (await res.json()) as { result: any; holder: { confirmed: boolean; code: string; en: string } }
  }

  const c1 = await challenge()
  assert.equal(c1.kind, 'ijazah')
  assert.equal(c1.holder, sitiKey('diploma').address, 'the holder proven on-chain is her diploma address')
  assert.equal(c1.verifier, 'api:PT Holder Check (uji)')
  const ch = decodeHolderChallenge(c1.challenge)
  // what the portal does after she confirms: sign with the diploma context key, hand back the answer code
  const answer = encodeHolderResponse({ nonce: ch.nonce, signature: await sitiKey('diploma').signTypedData(holderTypedData(ch)) })
  const ok = await verify({ purpose: 'Interview: holder check', holderProof: { challenge: c1.challenge, signature: answer } })
  assert.equal(ok.result.valid, true)
  assert.equal(ok.result.holderAddress, sitiKey('diploma').address)
  assert.deepEqual([ok.holder.confirmed, ok.holder.code], [true, 'confirmed'])
  assert.equal(ok.holder.en, 'Holder confirmed: the person presenting controls the holder address')
  // the same answer once more is refused
  assert.equal((await verify({ holderProof: { challenge: c1.challenge, signature: answer } })).holder.code, 'replayed')

  // her card key (or anyone else's) cannot prove the diploma
  const c2 = await challenge()
  const ch2 = decodeHolderChallenge(c2.challenge)
  const wrong = await verify({
    holderProof: { challenge: c2.challenge, signature: await sitiKey('card').signTypedData(holderTypedData(ch2)) },
  })
  assert.deepEqual([wrong.holder.confirmed, wrong.holder.code], [false, 'wrongSigner'])
  // without a proof: link only
  assert.equal((await verify({})).holder.code, 'notRequested')

  const siti = await ownCredentials(GRADUATE)
  const { entries } = (await (await access('/access/entries', GRADUATE, { credentials: siti })).json()) as { entries: any[] }
  const mine = entries.filter(e => e.organisation === 'PT Holder Check (uji)')
  assert.deepEqual(
    mine.map(e => e.holderConfirmed),
    [null, false, false, true],
  )
  assert.equal(mine.at(-1).purpose, 'Interview: holder check')
})
