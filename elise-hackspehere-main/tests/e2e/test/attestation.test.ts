// Dual attestation with commit-reveal across real services on a real chain:
// SIAKAD → campus-adapter → Neo Feeder → pddikti-attester, both sides sealing and revealing on AcademicAnchor.

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createApp as campusApp } from '@elise/campus-adapter'
import { academicAnchorAbi, type Connection, type ConsortiumDeployment, connect, programIdOf, revertName, send } from '@elise/chain'
import { createApp as feederApp } from '@elise/mock-neo-feeder'
import { SEMESTER, createApp as siakadApp } from '@elise/mock-siakad'
import { createApp as attesterApp } from '@elise/pddikti-attester'
import { type Hex, keccak256, toHex, zeroHash } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import {
  ATTESTER_AUDIENCE,
  campusAudience,
  cleanup,
  deployConsortium,
  grant,
  http,
  KEYS,
  KSA,
  KSB,
  listen,
  onCleanup,
  serviceToken,
  startAnvil,
} from '../src/harness.ts'

const PW = { PDDIKTI: 'rahasia-pddikti', [KSA]: 'rahasia-ksa', [KSB]: 'rahasia-ksb' }
// one portal↔service secret per service instance
const SECRET = {
  [KSA]: 'rahasia-layanan-kampus-a-untuk-e2e-0001',
  [KSB]: 'rahasia-layanan-kampus-b-untuk-e2e-0002',
  PDDIKTI: 'rahasia-layanan-pddikti-untuk-e2e-00003',
}
const adminOf = (program: string) => ({ sub: `admin.${program}`, role: 'admin' as const, program, aud: campusAudience(program) })
const reasonHash = (s: string) => keccak256(toHex(s))

let conn: Connection
let dep: ConsortiumDeployment
const url = { siakad: '', feeder: '', campusA: '', campusB: '', attester: '' }
let rootAgreed: Hex // last root both sides agreed on (KSA)

const status = async (campus: string) => (await http(`GET`, `${campus}/status/${SEMESTER}`)).body
const process_ = async () =>
  (await http('POST', `${url.attester}/process`)).body as { program: string; action: string; status?: string; root?: Hex; note?: string }[]
const forProgram = (items: Awaited<ReturnType<typeof process_>>, p: string) => items.find(x => x.program === p)

before(
  async () => {
    const chain = await startAnvil()
    dep = deployConsortium(chain.rpcUrl, chain.chainId)
    conn = connect(chain.rpcUrl, chain.chainId)

    const tmp = mkdtempSync(join(tmpdir(), 'elise-e2e-'))
    onCleanup(() => rmSync(tmp, { recursive: true, force: true }))
    const own = <T extends { close: () => unknown }>(x: T) => {
      onCleanup(() => x.close())
      return x
    }

    url.siakad = await listen(own(siakadApp({ dbPath: join(tmp, 'siakad.db') })).app)
    const feeder = own(feederApp({ dbPath: join(tmp, 'feeder.db'), passwords: new Map(Object.entries(PW)), allowTamper: true }))
    url.feeder = `${await listen(feeder.app)}/ws/live2.php`
    const common = {
      siakadUrl: url.siakad,
      feederUrl: url.feeder,
      rpcUrl: chain.rpcUrl,
      chainId: chain.chainId,
      deployment: dep,
      rpcPollMs: 50,
    }
    url.campusA = await listen(
      own(
        campusApp({
          ...common,
          campusKey: KEYS.campusA,
          programCode: KSA,
          feederPassword: PW[KSA],
          dataDir: join(tmp, 'campus-a'),
          auth: { secret: SECRET[KSA] },
        }),
      ).app,
    )
    url.campusB = await listen(
      own(
        campusApp({
          ...common,
          campusKey: KEYS.campusB,
          programCode: KSB,
          feederPassword: PW[KSB],
          dataDir: join(tmp, 'campus-b'),
          auth: { secret: SECRET[KSB] },
        }),
      ).app,
    )
    url.attester = await listen(
      own(
        attesterApp({
          authorityKey: KEYS.pddikti,
          feederUrl: url.feeder,
          feederPassword: PW.PDDIKTI,
          rpcUrl: chain.rpcUrl,
          chainId: chain.chainId,
          deployment: dep,
          dataDir: join(tmp, 'attester'),
          rpcPollMs: 50,
          auth: { secret: SECRET.PDDIKTI },
        }),
      ).app,
    )
    grant(url.campusA, SECRET[KSA], adminOf(KSA))
    grant(url.campusB, SECRET[KSB], adminOf(KSB))
    grant(url.attester, SECRET.PDDIKTI, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE })
  },
  { timeout: 300_000 },
)

after(cleanup)

test('a. report → attest → both reveal → SELARAS; a student proof verifies on-chain', async () => {
  const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER })
  assert.equal(rep.status, 201, JSON.stringify(rep.body))
  assert.equal(rep.body.revision, false)
  assert.equal(rep.body.count, 16) // 9 grades + 1 YUDISIUM + a KTM and a scholarship record for each of the 3 students
  let s = await status(url.campusA)
  assert.equal(s.status, 'MENUNGGU')
  assert.notEqual(s.round.issuerSeal, zeroHash)
  // a seal hides the root: nothing on-chain equals it yet
  assert.equal(s.history.issuer.length, 0)

  // revealing before PDDikti sealed is refused by the contract; the adapter just waits
  assert.deepEqual(
    (await http('POST', `${url.campusA}/reveal`)).body.map((x: { action: string }) => x.action),
    ['waiting'],
  )

  const items = await process_()
  assert.equal(forProgram(items, KSA)?.action, 'attested')
  assert.equal(forProgram(items, KSA)?.root, rep.body.root)
  assert.equal(forProgram(items, KSA)?.status, 'MENUNGGU') // campus hasn't revealed yet
  assert.equal(forProgram(items, KSB), undefined) // campus B hasn't sent anything

  const revealed = (await http('POST', `${url.campusA}/reveal`)).body
  assert.equal(revealed[0].action, 'revealed')
  s = await status(url.campusA)
  assert.equal(s.status, 'SELARAS')
  assert.equal(s.alignedRoot, rep.body.root)
  assert.ok(s.round.issuerRevealed && s.round.authorityRevealed)
  rootAgreed = rep.body.root

  // a second pass does nothing for a finished round
  assert.equal(forProgram(await process_(), KSA)?.action, 'done')

  const p = (await http('GET', `${url.campusA}/proof?semester=${SEMESTER}&nim=2305110002&course=IF2201`)).body
  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  assert.equal(await conn.client.readContract({ ...anchor, functionName: 'verify', args: [p.programId, SEMESTER, p.leaf, p.proof] }), true)
  const [nimHash, courseCode, credits, letterGrade, scoreX100, version] = p.fields
  const record = { nimHash, courseCode, credits, letterGrade, scoreX100, version }
  assert.equal(
    await conn.client.readContract({ ...anchor, functionName: 'verifyRecord', args: [p.programId, SEMESTER, record, p.proof] }),
    true,
  )
  const forged = { ...record, letterGrade: 'A', scoreX100: 9500 }
  assert.equal(
    await conn.client.readContract({ ...anchor, functionName: 'verifyRecord', args: [p.programId, SEMESTER, forged, p.proof] }),
    false,
  )
})

test('b. revision: SIAKAD edit → SELISIH on the campus seal → re-attested → SELARAS with the new root', async () => {
  const edit = await http('POST', `${url.siakad}/grades`, {
    program: KSA,
    semester: SEMESTER,
    nim: '2305110003',
    courseCode: 'IF2202',
    score: 71,
  })
  assert.equal(edit.body.version, 2)
  assert.equal((await http('POST', `${url.campusA}/reports`, { semester: SEMESTER })).status, 400) // reason required
  const reason = 'Koreksi nilai IF2202 mahasiswa 2305110003'
  const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason })
  assert.equal(rep.status, 201, JSON.stringify(rep.body))
  assert.equal(rep.body.revision, true)
  assert.notEqual(rep.body.root, rootAgreed)

  let s = await status(url.campusA)
  assert.equal(s.status, 'SELISIH') // visible the moment the revision is sealed
  assert.equal(s.alignedRoot, rootAgreed) // proofs keep verifying against the agreed root

  const items = await process_()
  assert.equal(forProgram(items, KSA)?.action, 'attested')
  assert.equal(forProgram(items, KSA)?.root, rep.body.root)
  await http('POST', `${url.campusA}/reveal`)
  s = await status(url.campusA)
  assert.equal(s.status, 'SELARAS')
  assert.equal(s.alignedRoot, rep.body.root)

  const feederIds = (await http('GET', `${url.campusA}/reports?semester=${SEMESTER}`)).body
    .map((r: { feeder_id: number }) => r.feeder_id)
    .reverse()
  assert.equal(s.history.issuer.length, 2)
  assert.equal(s.history.authority.length, 2)
  assert.deepEqual(
    s.history.issuer.map((e: { reasonHash: Hex }) => e.reasonHash),
    [zeroHash, reasonHash(reason)],
  )
  assert.deepEqual(
    s.history.authority.map((e: { reasonHash: Hex }) => e.reasonHash),
    feederIds.map((id: number) => reasonHash(`Pemeriksaan kiriman Neo Feeder #${id}`)),
  )
  assert.deepEqual(
    s.history.authority.map((e: { root: Hex }) => e.root),
    s.history.issuer.map((e: { root: Hex }) => e.root),
  )
  rootAgreed = rep.body.root
})

test('c. tampering between campus and PDDikti → SELISIH, alignedRoot unchanged', async () => {
  await http('POST', `${url.feeder.replace('/ws/live2.php', '')}/__test/tamper`, { program: KSA, semester: SEMESTER, enabled: true })
  onCleanup(() =>
    http('POST', `${url.feeder.replace('/ws/live2.php', '')}/__test/tamper`, { program: KSA, semester: SEMESTER, enabled: false }).catch(
      () => {},
    ),
  )
  await http('POST', `${url.siakad}/grades`, { program: KSA, semester: SEMESTER, nim: '2305110002', courseCode: 'IF2203', score: 85 })
  const rep = await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'Koreksi nilai IF2203 mahasiswa 2305110002' })
  assert.equal(rep.status, 201, JSON.stringify(rep.body))

  const items = await process_()
  const ksa = forProgram(items, KSA)
  assert.equal(ksa?.action, 'attested')
  assert.notEqual(ksa?.root, rep.body.root) // PDDikti rebuilt the root from what Feeder served
  await http('POST', `${url.campusA}/reveal`)

  const s = await status(url.campusA)
  assert.ok(s.round.issuerRevealed && s.round.authorityRevealed)
  assert.equal(s.status, 'SELISIH')
  assert.equal(s.alignedRoot, rootAgreed)
  assert.equal(s.history.issuer.at(-1).root, rep.body.root)
  assert.equal(s.history.authority.at(-1).root, ksa?.root)
})

test('d. campus A cannot report for campus B (Feeder refuses, contract reverts); B reports its own', async () => {
  const ws = (body: object) => http('POST', url.feeder, body)
  const token = (await ws({ act: 'GetToken', username: KSA, password: PW[KSA] })).body.data.token
  const rec = {
    nim: '2307120001',
    salt: `0x${'ab'.repeat(32)}`,
    courseCode: 'SI2201',
    credits: 3,
    letterGrade: 'A',
    score: '99.00',
    version: 1,
  }
  const refused = await ws({ act: 'InsertNilaiPerkuliahanKelas', token, record: { program: KSB, semester: SEMESTER, records: [rec] } })
  assert.equal(refused.body.error_code, 104)
  // campus A's secret doesn't open campus B's account either
  assert.equal((await ws({ act: 'GetToken', username: KSB, password: PW[KSA] })).body.error_code, 103)

  const accountA = privateKeyToAccount(KEYS.campusA)
  await assert.rejects(
    send(conn, accountA, {
      address: dep.anchor,
      abi: academicAnchorAbi,
      functionName: 'commitRoot',
      args: [programIdOf(KSB), SEMESTER, keccak256('0x01'), zeroHash],
    }),
    (e: unknown) => revertName(e) === 'NotProgramIssuer',
  )

  // B's own flow is unaffected, and A's SELISIH stays as it was
  const rep = await http('POST', `${url.campusB}/reports`, { semester: SEMESTER })
  assert.equal(rep.status, 201, JSON.stringify(rep.body))
  const items = await process_()
  assert.equal(forProgram(items, KSB)?.action, 'attested')
  assert.equal(forProgram(items, KSA)?.action, 'done')
  await http('POST', `${url.campusB}/reveal`)
  const b = await status(url.campusB)
  assert.equal(b.status, 'SELARAS')
  assert.equal(b.alignedRoot, rep.body.root)
  assert.equal((await status(url.campusA)).status, 'SELISIH')
})

test('e. service tokens: none → 401, other instance/role → 403, students only see their own proof', async () => {
  const none = { token: null }
  assert.equal((await http('GET', `${url.campusA}/health`, undefined, none)).status, 200)
  assert.equal((await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'x' }, none)).status, 401)
  assert.equal((await http('POST', `${url.attester}/process`, undefined, none)).status, 401)

  // KSB's admin, even with a token signed for the KSA instance, may not report for KSA
  const ksbAdminAtKsa = serviceToken(SECRET[KSA], { ...adminOf(KSB), aud: campusAudience(KSA) })
  assert.equal((await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'x' }, { token: ksbAdminAtKsa })).status, 403)
  // a token for the KSB instance is not valid at KSA at all
  assert.equal(
    (await http('POST', `${url.campusA}/reports`, { semester: SEMESTER, reason: 'x' }, { token: serviceToken(SECRET[KSB], adminOf(KSB)) }))
      .status,
    401,
  )
  // a campus admin cannot run PDDikti's check
  assert.equal(
    (
      await http('POST', `${url.attester}/process`, undefined, {
        token: serviceToken(SECRET.PDDIKTI, { ...adminOf(KSA), aud: ATTESTER_AUDIENCE }),
      })
    ).status,
    403,
  )

  const student = (nim: string) => serviceToken(SECRET[KSA], { sub: nim, role: 'mahasiswa', program: KSA, nim, aud: campusAudience(KSA) })
  const proofOf = (nim: string) => `${url.campusA}/proof?semester=${SEMESTER}&nim=${nim}&course=IF2201`
  assert.equal((await http('GET', proofOf('2305110001'), undefined, { token: student('2305110002') })).status, 403)
  const own = await http('GET', proofOf('2305110002'), undefined, { token: student('2305110002') })
  assert.equal(own.status, 200, JSON.stringify(own.body))
  assert.equal(own.body.root, (await status(url.campusA)).alignedRoot)

  // the queue view is read-only and pemerintah-only
  const q = await http('GET', `${url.attester}/queue`)
  assert.equal(q.status, 200, JSON.stringify(q.body))
  const ksa = q.body.find((e: { program: string }) => e.program === KSA)
  assert.deepEqual([ksa.semester, ksa.registered, ksa.step, ksa.status], [SEMESTER, true, 'done', 'SELISIH'])
  assert.equal((await http('GET', `${url.attester}/queue`, undefined, { token: student('2305110002') })).status, 401)
})
