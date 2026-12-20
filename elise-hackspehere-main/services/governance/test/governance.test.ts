import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  attachReasons,
  callHash,
  decodeCall,
  encodeTemplate,
  type GovernanceSnapshot,
  type GovernedDeployment,
  type ProposalState,
  ROLES,
  reasonHash,
  TEMPLATE_IDS,
  TEMPLATES,
  templateArgs,
} from '@elise/chain'
import { GOVERNANCE_AUDIENCE, signServiceToken, type TokenSubject } from '@elise/service-auth'
import { getAddress, type Hex, keccak256, toHex, zeroAddress } from 'viem'
import { configFromEnv, createApp, type GovernanceChain } from '../src/index.ts'

const SECRET = 'g'.repeat(40)
const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const DEP: GovernedDeployment = {
  council: a(0xc0),
  anchor: a(0xa1),
  sbt: a(0xa2),
  payments: a(0xa3),
  fund: a(0xa4),
  cards: a(0xa5),
  programCodes: [KSA, KSB],
}
const SUPERADMIN = a(0x5a)
const BANK = a(0xba)
const NEW_KEY = a(0xcc)
const DELAY = 120
const REASON = 'Kunci KSB dilaporkan bocor oleh kampus (tiket 2026-031)'

/** The council in memory: one superadmin member, threshold 1, the proposer's approval queues it at once. */
function fakeChain() {
  let now = 1_800_000_000
  let tx = 0
  const nextTx = () => `0x${(++tx).toString(16).padStart(64, '0')}` as Hex
  const issuers = new Map<string, Hex>([
    [keccak256(toHex(KSA)), a(0x01)],
    [keccak256(toHex(KSB)), a(0x03)],
  ])
  const roles = new Set([`${DEP.payments}|${ROLES.BANK}|${BANK}`.toLowerCase()])
  const proposals: {
    target: Hex
    data: Hex
    descriptionHash: Hex
    eta: number
    approved: boolean
    executed: boolean
    cancelled: boolean
    at: number
  }[] = []
  const pauses: { tx: Hex; suffix: Hex; at: number }[] = []
  const stateOf = (p: (typeof proposals)[number]): ProposalState =>
    p.executed ? 'EXECUTED' : p.cancelled ? 'CANCELLED' : !p.approved ? 'PENDING' : now >= p.eta ? 'READY' : 'QUEUED'
  const get = (id: number) => {
    const p = proposals[id]
    if (!p) throw Object.assign(new Error('UnknownProposal'), { revert: 'UnknownProposal' })
    return p
  }
  const chain: GovernanceChain = {
    address: SUPERADMIN,
    deployment: DEP,
    chainTime: async () => now,
    delay: async () => DELAY,
    issuerOf: async id => issuers.get(id.toLowerCase()) ?? zeroAddress,
    hasRole: async (contract, role, who) => roles.has(`${contract}|${role}|${who}`.toLowerCase()),
    async propose(target, data, descriptionHash) {
      proposals.push({ target, data, descriptionHash, eta: now + DELAY, approved: true, executed: false, cancelled: false, at: now })
      return { id: proposals.length - 1, tx: nextTx() }
    },
    async approve(id) {
      const p = get(id)
      p.approved = true
      p.eta = now + DELAY
      return nextTx()
    },
    async revokeApproval(id) {
      get(id).approved = false
      return nextTx()
    },
    async execute(id) {
      const p = get(id)
      if (stateOf(p) !== 'READY') throw new Error('NotReady')
      p.executed = true
      return nextTx()
    },
    async cancel(id) {
      get(id).cancelled = true
      return nextTx()
    },
    async pause(suffix) {
      const t = nextTx()
      pauses.push({ tx: t, suffix, at: now })
      return { tx: t, until: now + 14 * 86400 }
    },
    async snapshot(): Promise<GovernanceSnapshot> {
      return {
        chainTime: now,
        proposals: proposals.map((p, id) => ({
          id,
          target: p.target,
          data: p.data,
          descriptionHash: p.descriptionHash,
          proposer: SUPERADMIN,
          state: stateOf(p),
          eta: p.approved && !p.executed && !p.cancelled ? p.eta : null,
          approvals: { gov: p.approved ? 1 : 0, campus: 0 },
          approvers: p.approved ? [SUPERADMIN] : [],
          decoded: decodeCall(DEP, p.target, p.data),
          proposedAt: p.at,
          queuedAt: p.at,
          executedAt: null,
          cancelledAt: null,
          steps: [],
        })),
        pauses: pauses.map(p => ({
          kind: 'paused',
          by: SUPERADMIN,
          byCouncil: false,
          until: p.at + 14 * 86400,
          at: p.at,
          tx: p.tx,
          reasonHash: p.suffix,
        })),
        authority: {
          council: {
            address: DEP.council,
            members: [{ address: SUPERADMIN, group: 'PEMERINTAH' }],
            requiredGov: 1,
            requiredCampus: 0,
            delay: DELAY,
          },
          programs: [],
          roles: [],
          pause: { paused: pauses.length > 0, pausedUntil: 0, pauseWindow: 14 * 86400, guardians: [] },
          cardMaxValidity: 365 * 86400,
        },
      }
    },
  }
  return { chain, proposals, pauses, advance: (s: number) => (now += s) }
}

function setup() {
  const fake = fakeChain()
  const { app, close } = createApp(
    {
      superadminKey: '0x01',
      rpcUrl: 'http://unused',
      chainId: 1,
      deployment: 'unused',
      dataDir: ':memory:',
      labels: { [BANK]: 'Bank mitra (simulasi)' },
      auth: { secret: SECRET },
    },
    { chain: fake.chain },
  )
  const as = (subject: TokenSubject | null) => (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(subject ? { authorization: `Bearer ${signServiceToken(SECRET, { ...subject, aud: GOVERNANCE_AUDIENCE })}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return {
    ...fake,
    close,
    superadmin: as({ sub: 'superadmin', role: 'pemerintah', perms: ['superadmin'] }),
    lldikti: as({ sub: 'lldikti', role: 'pemerintah' }),
    admin: as({ sub: 'admin.ksb', role: 'admin', program: KSB }),
    anonymous: as(null),
  }
}

test('proposals come only from templates, each with a reason whose hash goes on-chain', async () => {
  const s = setup()
  try {
    const raw = await s.superadmin('POST', '/proposals', { target: DEP.anchor, data: '0x3f4ba83a', reason: REASON })
    assert.equal(raw.status, 400, 'raw target + calldata is refused')
    assert.match((await raw.json()).error, /hanya dari templat/)
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'renounceRole', reason: REASON })).status, 400)

    for (const reason of [undefined, '', '   ', 'bocor']) {
      const r = await s.superadmin('POST', '/proposals', { template: 'rotateIssuer', program: KSB, account: NEW_KEY, reason })
      assert.equal(r.status, 400, `reason ${JSON.stringify(reason)}`)
      assert.match((await r.json()).error, /Alasan wajib/)
    }
    assert.equal(
      (await s.superadmin('POST', '/proposals', { template: 'rotateIssuer', program: 'XYZ/S1', account: NEW_KEY, reason: REASON })).status,
      400,
    )
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'grantBank', account: 'bukan-alamat', reason: REASON })).status, 400)
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'setCardMaxValidity', days: 10, reason: REASON })).status, 400)
    assert.equal(s.proposals.length, 0, 'nothing reached the chain')

    const ok = await s.superadmin('POST', '/proposals', {
      template: 'rotateIssuer',
      program: KSB,
      account: NEW_KEY,
      reason: `  ${REASON}\r\n`,
    })
    assert.equal(ok.status, 201)
    const created = await ok.json()
    assert.equal(created.id, 0)
    assert.equal(created.descriptionHash, reasonHash(REASON), 'the trimmed reason is what is hashed')
    assert.equal(s.proposals[0]?.descriptionHash, reasonHash(REASON))
    assert.equal(s.proposals[0]?.target, DEP.anchor)

    // the same open proposal twice, or one that changes nothing, is refused
    assert.equal(
      (await s.superadmin('POST', '/proposals', { template: 'rotateIssuer', program: KSB, account: NEW_KEY, reason: REASON })).status,
      409,
    )
    assert.equal(
      (await s.superadmin('POST', '/proposals', { template: 'rotateIssuer', program: KSA, account: a(0x01), reason: REASON })).status,
      409,
    )
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'grantBank', account: BANK, reason: REASON })).status, 409)
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'revokeFunder', account: BANK, reason: REASON })).status, 409)

    // the reason is public, and hashes to what the chain holds
    const reg = await (await s.anonymous('GET', '/public/registry')).json()
    assert.deepEqual(
      reg.reasons.map((r: { hash: string; reason: string }) => [r.hash, r.reason]),
      [[reasonHash(REASON), REASON]],
    )
    assert.equal(reg.labels[BANK], 'Bank mitra (simulasi)')
    assert.doesNotMatch(JSON.stringify(reg), /superadmin"/, 'no logins in the public registry')
  } finally {
    s.close()
  }
})

test('only the superadmin acts; other government accounts read; campus and anonymous callers are refused', async () => {
  const s = setup()
  try {
    const body = { template: 'grantFunder', account: a(0xf2), reason: 'Pemprov menjadi pemberi dana beasiswa daerah' }
    for (const who of [s.lldikti, s.admin]) {
      assert.equal((await who('POST', '/proposals', body)).status, 403)
      assert.equal((await who('POST', '/pause', { reason: REASON })).status, 403)
    }
    assert.equal((await s.anonymous('POST', '/proposals', body)).status, 401)
    assert.equal((await s.anonymous('GET', '/state')).status, 401)
    assert.equal(s.proposals.length, 0)

    assert.equal((await s.superadmin('POST', '/proposals', body)).status, 201)
    for (const path of ['/proposals/0/approve', '/proposals/0/revoke-approval', '/proposals/0/execute', '/proposals/0/cancel'])
      assert.equal((await s.lldikti('POST', path)).status, 403, path)

    const state = await s.lldikti('GET', '/state')
    assert.equal(state.status, 200, 'any government account reads the decoded list')
    const report = await state.json()
    assert.equal(report.proposals[0].decoded.template, 'grantFunder')
    assert.deepEqual(report.proposals[0].reason, { text: body.reason, matches: true })
    assert.equal((await s.admin('GET', '/state')).status, 403)
  } finally {
    s.close()
  }
})

test('hold, approve, execute after the timelock, cancel; emergency pause carries its reason hash', async () => {
  const s = setup()
  try {
    await s.superadmin('POST', '/proposals', {
      template: 'setCardMaxValidity',
      days: 540,
      reason: 'KTM berlaku tiga semester untuk mahasiswa cuti',
    })
    let r = await s.superadmin('POST', '/proposals/0/execute')
    assert.equal(r.status, 502, 'not executable during the timelock')
    r = await s.superadmin('POST', '/proposals/0/revoke-approval')
    assert.equal((await r.json()).state, 'PENDING')
    r = await s.superadmin('POST', '/proposals/0/approve')
    assert.equal((await r.json()).state, 'QUEUED')
    s.advance(DELAY)
    r = await s.superadmin('POST', '/proposals/0/execute')
    assert.equal(r.status, 200)
    assert.equal((await r.json()).state, 'EXECUTED')
    assert.equal((await s.superadmin('POST', '/proposals/x/approve')).status, 400)

    await s.superadmin('POST', '/proposals', { template: 'unpause', reason: 'Insiden selesai, kunci KSB sudah diganti' })
    r = await s.superadmin('POST', '/proposals/1/cancel')
    assert.equal((await r.json()).state, 'CANCELLED')

    assert.equal((await s.superadmin('POST', '/pause', {})).status, 400, 'a pause needs a reason too')
    const reason = 'Kunci kampus KSB bocor: hentikan semua penulisan'
    r = await s.superadmin('POST', '/pause', { reason })
    assert.equal(r.status, 201)
    assert.equal(s.pauses[0]?.suffix, reasonHash(reason))
    const report = await (await s.lldikti('GET', '/state')).json()
    assert.deepEqual(report.pauses[0].reason, { text: reason, matches: true })
  } finally {
    s.close()
  }
})

test('an explanation is stored once, only for the call the chain holds, and published', async () => {
  const s = setup()
  try {
    const r = await s.superadmin('POST', '/proposals', { template: 'rotateIssuer', program: KSB, account: NEW_KEY, reason: REASON })
    assert.equal(r.status, 201)
    const { id, target, data } = (await r.json()) as { id: number; target: Hex; data: Hex }
    const text = 'Usulan ini mengganti kunci kampus Kampus Simulasi B · S1 Sistem Informasi.'
    const good = { text, origin: 'ai', callHash: callHash(target, data) }

    assert.equal((await s.lldikti('POST', `/proposals/${id}/explanation`, good)).status, 403)
    assert.equal((await s.superadmin('POST', '/proposals/9/explanation', good)).status, 404)
    for (const bad of [
      { ...good, text: 'pendek' },
      { ...good, origin: 'model' },
      { ...good, callHash: '0x12' },
    ])
      assert.equal((await s.superadmin('POST', `/proposals/${id}/explanation`, bad)).status, 400, JSON.stringify(bad))
    const wrongCall = await s.superadmin('POST', `/proposals/${id}/explanation`, { ...good, callHash: callHash(DEP.anchor, '0x3f4ba83a') })
    assert.equal(wrongCall.status, 409)
    assert.match((await wrongCall.json()).error, /tidak dibuat untuk panggilan/)

    assert.equal((await s.superadmin('POST', `/proposals/${id}/explanation`, good)).status, 201)
    const again = await s.superadmin('POST', `/proposals/${id}/explanation`, { ...good, text: `${text} Ditulis ulang.` })
    assert.equal(again.status, 409, 'write-once')

    const reg = (await (await s.anonymous('GET', '/public/registry')).json()) as { explanations: { proposal: number; text: string }[] }
    assert.deepEqual(
      reg.explanations.map(e => [e.proposal, e.text]),
      [[id, text]],
    )
  } finally {
    s.close()
  }
})

test('templates encode the calls they describe, and every call decodes back', () => {
  const ctx = { now: 1_800_000_000, delay: DELAY }
  const cases = {
    registerProgram: [
      { newProgram: 'ksc/s1-statistika', account: NEW_KEY },
      DEP.anchor,
      /^Daftarkan prodi baru 0x[0-9a-f]{8}… dengan kunci kampus /,
      null,
    ],
    rotateIssuer: [{ program: KSB, account: NEW_KEY }, DEP.anchor, `Ganti kunci kampus ${KSB} ke ${NEW_KEY}`, KSB],
    suspendIssuer: [{ program: KSA }, DEP.anchor, `Bekukan kunci kampus ${KSA}`, KSA],
    grantBank: [{ account: BANK }, DEP.payments, `Izinkan ${BANK} mencatat pembayaran sebagai bank mitra`, null],
    revokeBank: [{ account: BANK }, DEP.payments, `Hentikan ${BANK} mencatat pembayaran baru sebagai bank mitra`, null],
    grantFunder: [{ account: BANK }, DEP.fund, `Izinkan ${BANK} membuat dana beasiswa dan menyetujui penerimanya`, null],
    revokeFunder: [{ account: BANK }, DEP.fund, `Hentikan ${BANK} membuat dana beasiswa atau menyetujui penerima baru`, null],
    setCardMaxValidity: [{ days: '540' }, DEP.cards, 'Ubah masa berlaku maksimum KTM menjadi 540 hari', null],
    unpause: [{}, DEP.anchor, 'Akhiri jeda: semua pencatatan di jaringan ELISE berjalan lagi', null],
    pauseUntil: [{ days: 3 }, DEP.anchor, /^Hentikan semua pencatatan di jaringan ELISE sampai /, null],
  } as const
  assert.deepEqual(Object.keys(cases).sort(), [...TEMPLATE_IDS].sort())
  for (const [template, [params, target, summary, program]] of Object.entries(cases)) {
    const id = template as keyof typeof cases
    const call = encodeTemplate(DEP, id, templateArgs(DEP, id, params), ctx)
    assert.equal(call.target, target, template)
    const d = decodeCall(DEP, call.target, call.data)
    assert.equal(d.template, id, template)
    if (typeof summary === 'string') assert.equal(d.summary, summary)
    else assert.match(d.summary, summary)
    assert.equal(d.program, program)
    assert.equal(d.title, TEMPLATES[id].title, template)
  }
  // what the portal shows is plain language: contract, function and role names stay in the technical details
  const technical =
    /PaymentLedger|EducationFund|AcademicAnchor|StudentCardRegistry|GovernanceCouncil|\bBANK\b|\bFUNDER\b|grantRole|revokeRole|rotateIssuer|setMaxValidity|pauseUntil|unpause/
  for (const id of TEMPLATE_IDS) {
    assert.doesNotMatch(TEMPLATES[id].title, technical, id)
    assert.doesNotMatch(TEMPLATES[id].description, technical, id)
    const call = encodeTemplate(DEP, id, templateArgs(DEP, id, cases[id][0]), ctx)
    const d = decodeCall(DEP, call.target, call.data)
    assert.doesNotMatch(d.summary, technical, id)
    assert.ok(d.contract && d.fn, 'the technical names are still there for the details')
  }
  assert.equal(TEMPLATES.grantBank.title, 'Izinkan bank mitra baru mencatat pembayaran')
  const until = encodeTemplate(DEP, 'pauseUntil', templateArgs(DEP, 'pauseUntil', { days: 3 }), ctx)
  assert.equal(
    decodeCall(DEP, until.target, until.data).args[0]?.value,
    String(ctx.now + DELAY + 3 * 86400),
    'counted from the earliest execution',
  )

  // something no template makes is still shown, never hidden
  const other = decodeCall(DEP, DEP.anchor, '0xdeadbeef')
  assert.equal(other.template, null)
  assert.match(other.summary, /0xdeadbeef/)
  const unknown = decodeCall(DEP, a(0x99), '0x3f4ba83a')
  assert.equal(unknown.contract, a(0x99))
})

test('register a new program: code format, not yet registered, one open proposal per code; its code is published and checked', async () => {
  const s = setup()
  const KSC = 'KSC/S1-STATISTIKA'
  const reason = 'Kampus Simulasi C membuka prodi Statistika (SK izin 2026-077, simulasi)'
  try {
    for (const newProgram of ['', 'ksc', 'KSC S1', 'KSC/S1_STATISTIKA', `KSC/${'X'.repeat(70)}`]) {
      const r = await s.superadmin('POST', '/proposals', { template: 'registerProgram', newProgram, account: NEW_KEY, reason })
      assert.equal(r.status, 400, newProgram)
      assert.match((await r.json()).error, /Kode prodi/)
    }
    const known = await s.superadmin('POST', '/proposals', { template: 'registerProgram', newProgram: KSA, account: NEW_KEY, reason })
    assert.match((await known.json()).error, /sudah terdaftar/)
    assert.equal((await s.superadmin('POST', '/proposals', { template: 'registerProgram', newProgram: KSC, reason })).status, 400)
    assert.equal(s.proposals.length, 0)

    const ok = await s.superadmin('POST', '/proposals', {
      template: 'registerProgram',
      newProgram: 'ksc/s1-statistika',
      account: NEW_KEY,
      reason,
    })
    assert.equal(ok.status, 201)
    // a second registration of the same code, even with another key, waits for the first
    const again = await s.superadmin('POST', '/proposals', { template: 'registerProgram', newProgram: KSC, account: a(0xcd), reason })
    assert.equal(again.status, 409)

    const reg = await (await s.anonymous('GET', '/public/registry')).json()
    assert.deepEqual(reg.programs, [{ code: KSC, programId: keccak256(toHex(KSC)) }])
    const report = await (await s.lldikti('GET', '/state')).json()
    const d = report.proposals[0].decoded
    assert.equal(d.template, 'registerProgram')
    assert.equal(d.program, KSC, 'named from the published code')
    assert.equal(d.summary, `Daftarkan prodi baru ${KSC} dengan kunci kampus ${NEW_KEY}`)
    assert.equal(d.args[0].value, KSC)
  } finally {
    s.close()
  }
  // a published code that doesn't hash to the id it claims names nothing
  const lie = attachReasons(
    {
      chainTime: 0,
      proposals: [
        {
          id: 0,
          descriptionHash: reasonHash(REASON),
          decoded: decodeCall(
            DEP,
            DEP.anchor,
            encodeTemplate(DEP, 'registerProgram', templateArgs(DEP, 'registerProgram', { newProgram: KSC, account: NEW_KEY })).data,
          ),
        },
      ],
      pauses: [],
      authority: { programs: [{ program: null, programId: keccak256(toHex(KSC)), issuer: NEW_KEY, suspended: false, rotations: 0 }] },
    } as unknown as GovernanceSnapshot,
    { reasons: [], pauses: [], labels: {}, programs: [{ code: 'KSD/S1-PALSU', programId: keccak256(toHex(KSC)) }] },
  )
  assert.equal(lie.proposals[0]?.decoded.program, null)
  assert.equal(lie.authority.programs[0]?.program, null)
})

test('a published reason that was altered does not match the chain', () => {
  const snap = {
    chainTime: 0,
    proposals: [{ id: 0, descriptionHash: reasonHash(REASON) }],
    pauses: [],
    authority: {},
  } as unknown as GovernanceSnapshot
  const tampered = attachReasons(snap, {
    reasons: [{ hash: reasonHash(REASON), reason: `${REASON}.`, template: 'rotateIssuer', createdAt: '' }],
    pauses: [],
    labels: {},
  })
  assert.deepEqual(tampered.proposals[0]?.reason, { text: `${REASON}.`, matches: false })
  assert.equal(attachReasons(snap, null).proposals[0]?.reason, null)
})

test('config: SERVICE_AUTH_SECRET is required; no secret, no service', () => {
  const env = { SUPERADMIN_KEY: '0x01', RPC_URL: 'http://x', CHAIN_ID: '1', DEPLOYMENT: 'd.json' }
  assert.throws(() => configFromEnv(env), /SERVICE_AUTH_SECRET/)
  assert.throws(() => configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET, ADDRESS_BOOK: '{' }), /ADDRESS_BOOK/)
  assert.equal(configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }).port, 4723)
  assert.throws(() => createApp({ ...configFromEnv({ ...env, SERVICE_AUTH_SECRET: SECRET }), auth: { secret: 'short' } }), /32/)
})
