// KIP service (Puslapdik): holds only the FUNDER key. Decides eligibility from government-accessible data only (the
// agreed report read through Neo Feeder with the Puslapdik account, checked against AcademicAnchor), authorizes
// eligible students on EducationFund with a Merkle proof, a recipient wallet and an amount commitment, re-checks
// right before asking the bank to pay (cancelling when the program turned SELISIH), and tracks each student's
// acknowledgement.
import {
  academicAnchorAbi,
  type ConsortiumDeployment,
  chainFor,
  educationFundAbi,
  feeScheduleAbi,
  programIdOf,
  revertName,
  rpcTransport,
  STATUS,
  send,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { amountCommitment, buildTree, canonical, FEE_TYPE, type GradeRecord, proofFor } from '@elise/hashing'
import { ACKNOWLEDGE_TYPES, fundDomain } from '@elise/hashing/typed-data'
import {
  assertSecret,
  authenticate,
  forbidden,
  KIP_AUDIENCE,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  createPublicClient,
  getAddress,
  type Hex,
  isAddress,
  isAddressEqual,
  keccak256,
  type PublicClient,
  parseSignature,
  recoverTypedDataAddress,
  toHex,
  zeroAddress,
  zeroHash,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { ApplicationError, createApplications, mountApplications } from './applications.ts'
import { acknowledgement, type Decision, DISBURSEMENT_STATES, decide, type ProgramView, REASONS } from './eligibility.ts'
import { type Item, openStore, randomHex32 } from './store.ts'

export { type ApplicationOps, type Applications, type ApplicationView, createApplications, type WindowView } from './applications.ts'
export { acknowledgement, type Decision, decide, type ProgramView, REASONS } from './eligibility.ts'
export { filesKeyFrom, MAX_DOCUMENT_BYTES, sniffType } from './files.ts'
export { openStore } from './store.ts'

export type Config = {
  funderKey: Hex
  feederUrl: string
  /** government read-only Feeder account; defaults to "PUSLAPDIK" */
  feederUsername?: string
  feederPassword: string
  /** core bank API for payouts, and Puslapdik's client key there */
  bankUrl: string
  bankApiKey?: string
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  dataDir: string
  rpcPollMs?: number
  /** time a student has to acknowledge after the payout before it shows as OVERDUE (default 30 days) */
  ackDeadlineSec?: number
  /** secret shared with the portal for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: { secret: string }
  /** FILES_KEY (at least 32 bytes): encrypts supporting documents of scholarship applications; without it they are refused */
  filesKey?: string
}

type FeederSubmission = { id: number; program: string; semester: number; count: number; submitted_at: string }
type FeederResponse<T> = { error_code: number; error_desc: string; data: T }

function feederClient(url: string, username: string, password: string) {
  async function call<T>(body: Record<string, unknown>): Promise<T> {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json()) as FeederResponse<T>
    if (json.error_code !== 0) throw new Error(`Neo Feeder: ${json.error_desc}`)
    return json.data
  }
  const token = async () => (await call<{ token: string }>({ act: 'GetToken', username, password })).token
  return {
    list: async (semester: number) => call<FeederSubmission[]>({ act: 'GetListKirimanNilai', token: await token(), filter: { semester } }),
    detail: async (id: number) =>
      call<{ id: number; program: string; semester: number; records: GradeRecord[] }>({
        act: 'GetDetailNilaiPerkuliahanKelas',
        token: await token(),
        filter: { id },
      }),
  }
}

class KipError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new KipError(status, message)

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

const checkSemester = (v: unknown) => {
  if (!Number.isInteger(v) || (v as number) <= 0 || (v as number) > 0xffffffff) throw fail(400, 'semester tidak valid')
  return v as number
}
const academicYearOf = (semester: number) => Math.floor(semester / 10)
export const fundIdOf = (code: string) => keccak256(toHex(code.trim()))
const reasonHash = (reason: string) => keccak256(toHex(reason))

/** `wallet` is the student's registered wallet, or the zero address when they have none yet (held, never authorized). */
export type StudentInput = { nim: string; wallet: Hex; golongan: number; allowance: number }
const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

function parseStudents(v: unknown): StudentInput[] {
  if (!Array.isArray(v) || !v.length || v.length > 1000) throw fail(400, 'students wajib (1–1000)')
  return v.map((s, i) => {
    const x = s as Record<string, unknown>
    if (typeof x?.nim !== 'string' || !x.nim.trim()) throw fail(400, `students[${i}].nim wajib`)
    if (x.wallet === undefined || x.wallet === null || x.wallet === '') x.wallet = zeroAddress
    if (typeof x.wallet !== 'string' || !isAddress(x.wallet, { strict: false }))
      throw fail(400, `students[${i}].wallet harus alamat dompet`)
    const golongan = x.golongan ?? 1
    if (!Number.isInteger(golongan) || (golongan as number) < 0 || (golongan as number) > 255)
      throw fail(400, `students[${i}].golongan tidak valid`)
    if (!Number.isInteger(x.allowance) || (x.allowance as number) < 0) throw fail(400, `students[${i}].allowance tidak valid`)
    return { nim: x.nim.trim().toUpperCase(), wallet: getAddress(x.wallet), golongan: golongan as number, allowance: x.allowance as number }
  })
}

export function createKip(config: Config) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
  const account = privateKeyToAccount(config.funderKey)
  const chain = chainFor(config.chainId, config.rpcUrl)
  const conn = {
    chain,
    client: createPublicClient({
      chain,
      transport: rpcTransport(config.rpcUrl),
      pollingInterval: config.rpcPollMs ?? 4000,
    }) as PublicClient,
  }
  const store = openStore(config.dataDir)
  const feeder = feederClient(config.feederUrl, config.feederUsername ?? 'PUSLAPDIK', config.feederPassword)
  const exclusive = serial()
  const deadline = config.ackDeadlineSec ?? 30 * 24 * 3600
  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  const fund = { address: dep.fund, abi: educationFundAbi } as const
  const fees = { address: dep.fees, abi: feeScheduleAbi } as const

  async function bank<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${config.bankUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(config.bankApiKey ? { 'x-api-key': config.bankApiKey } : {}) },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw fail(502, `Bank: ${json.error ?? res.status}`)
    return json
  }

  const statusOf = async (programId: Hex, semester: number) =>
    STATUS[(await conn.client.readContract({ ...anchor, functionName: 'status', args: [programId, semester] }))[0]] ?? 'MENUNGGU'

  /** Every program's view of a semester from Feeder + chain: newest submission, agreed submission, status. */
  async function views(semester: number): Promise<ProgramView[]> {
    const list = await feeder.list(semester)
    const byProgram = new Map<string, FeederSubmission[]>()
    for (const s of list) if (s.semester === semester) byProgram.set(s.program, [...(byProgram.get(s.program) ?? []), s])
    return Promise.all(
      [...byProgram].map(async ([program, subs]) => {
        const newest = [...subs].sort((a, b) => b.id - a.id)
        const latest = (await feeder.detail((newest[0] as FeederSubmission).id)).records
        if (!dep.programCodes.includes(program)) return { program, status: null, agreed: null, latest }
        const programId = programIdOf(program)
        const [status, aligned] = await Promise.all([
          statusOf(programId, semester),
          conn.client.readContract({ ...anchor, functionName: 'alignedRoot', args: [programId, semester] }),
        ])
        let agreed: GradeRecord[] | null = null
        if (aligned !== zeroHash) {
          for (const s of newest) {
            const records = s.id === newest[0]?.id ? latest : (await feeder.detail(s.id)).records
            if (buildTree(records).root === aligned) {
              agreed = records
              break
            }
          }
        }
        return { program, status, agreed, latest }
      }),
    )
  }

  /** Decision plus the proof that backs a LULUS (verified against the chain now). */
  async function decideWithProof(nim: string, semester: number, vs: ProgramView[]) {
    const d = decide(nim, vs)
    if (d.result !== 'LULUS' || !d.program || !d.record) return { decision: d, proof: null as Hex[] | null }
    const programId = programIdOf(d.program)
    const agreed = vs.find(v => v.program === d.program)?.agreed as GradeRecord[]
    const pkg = proofFor(buildTree(agreed).tree, d.record, programId, semester)
    const ok = await conn.client.readContract({
      ...anchor,
      functionName: 'verifyRecord',
      args: [programId, semester, recordStruct(d.record), pkg.proof],
    })
    if (!ok) return { decision: { ...d, result: 'DITAHAN', reason: REASONS.badProof, record: null } as Decision, proof: null }
    return { decision: d, proof: pkg.proof }
  }

  const recordStruct = (r: GradeRecord) => {
    const [nimHash, courseCode, credits, letterGrade, scoreX100, version] = canonical(r)
    return { nimHash, courseCode, credits, letterGrade, scoreX100, version }
  }

  async function check(semesterIn: unknown, nimsIn: unknown) {
    const semester = checkSemester(semesterIn)
    if (!Array.isArray(nimsIn) || !nimsIn.every(n => typeof n === 'string' && n.trim())) throw fail(400, 'nims wajib')
    const vs = await views(semester)
    return Promise.all(
      (nimsIn as string[]).map(async n => {
        const { nim, result, reason, program } = (await decideWithProof(n, semester, vs)).decision
        return { nim, result, reason, program }
      }),
    )
  }

  // ---- funds ----

  function createFund(codeIn: unknown, nameIn: unknown) {
    if (typeof codeIn !== 'string' || !codeIn.trim() || typeof nameIn !== 'string' || !nameIn.trim()) throw fail(400, 'code dan name wajib')
    const fundId = fundIdOf(codeIn)
    return exclusive(async () => {
      const existing = store.fund(fundId)
      if (existing?.state === 'created') throw fail(409, 'Dana ini sudah ada')
      if (!existing)
        store.addFund({ fund_id: fundId, code: codeIn.trim(), name: nameIn.trim(), name_hash: keccak256(toHex(nameIn.trim())) })
      const f = store.fund(fundId) as NonNullable<ReturnType<typeof store.fund>>
      try {
        const { hash } = await send(conn, account, { ...fund, functionName: 'createFund', args: [fundId, f.name_hash] })
        store.setFund(fundId, 'created', { tx: hash })
      } catch (e) {
        const onChain = await conn.client.readContract({ ...fund, functionName: 'funds', args: [fundId] })
        if (revertName(e) === 'FundExists' && onChain[0] === account.address) store.setFund(fundId, 'created')
        else {
          store.setFund(fundId, 'failed', { error: revertName(e) ?? (e as Error).message })
          throw e
        }
      }
      return store.fund(fundId)
    })
  }

  // ---- batches ----

  /** Check every student of a batch now and store the decision (with record + proof for LULUS). */
  async function createBatch(fundIn: unknown, semesterIn: unknown, studentsIn: unknown) {
    const semester = checkSemester(semesterIn)
    const f = typeof fundIn === 'string' ? store.fund(fundIn) : undefined
    if (f?.state !== 'created') throw fail(404, 'Dana tidak ditemukan')
    const students = parseStudents(studentsIn)
    const vs = await views(semester)
    const decided = await Promise.all(
      students.map(async s => {
        const r = await decideWithProof(s.nim, semester, vs)
        if (r.decision.result !== 'LULUS' || s.wallet !== zeroAddress) return { s, ...r }
        return { s, decision: { ...r.decision, result: 'DITAHAN', reason: REASONS.noWallet, record: null } as Decision, proof: null }
      }),
    )
    const batchId = store.addBatch(f.fund_id, semester)
    for (const { s, decision: d, proof } of decided) {
      store.addItem({
        batch_id: batchId,
        fund_id: f.fund_id,
        semester,
        nim: s.nim,
        wallet: s.wallet,
        golongan: s.golongan,
        allowance: s.allowance,
        program: d.program,
        result: d.result,
        reason: d.reason,
        nim_hash: d.record ? canonical(d.record)[0] : null,
        record: d.record ? JSON.stringify(d.record) : null,
        proof: proof ? JSON.stringify(proof) : null,
        state: d.result === 'LULUS' ? 'eligible' : 'held',
      })
    }
    return batch(batchId)
  }

  const disbursementOf = (i: Item) =>
    conn.client.readContract({ ...fund, functionName: 'disbursement', args: [i.fund_id, i.semester, i.nim_hash as Hex] })

  /** One eligible row: salt + commitment stored first, then EducationFund.authorize. Call inside `exclusive`. */
  async function authorizeItem(i: Item) {
    const holder = store.active(i.fund_id, i.semester, i.nim)
    if (holder && holder.id !== i.id) {
      store.update(i.id, { error: `sudah diotorisasi di batch #${holder.batch_id}` })
      return
    }
    const salt = randomHex32()
    const amountHash = amountCommitment(i.allowance, salt)
    store.update(i.id, { state: 'authorizing', salt, amount_hash: amountHash, error: null })
    const record = JSON.parse(i.record as string) as GradeRecord
    try {
      const { hash } = await send(conn, account, {
        ...fund,
        functionName: 'authorize',
        args: [
          i.fund_id,
          programIdOf(i.program as string),
          i.semester,
          recordStruct(record),
          JSON.parse(i.proof as string) as Hex[],
          i.wallet,
          amountHash,
        ],
      })
      store.update(i.id, { state: 'authorized', authorize_tx: hash })
    } catch (e) {
      const name = revertName(e)
      if (!name) throw e
      store.update(i.id, { state: 'failed', error: name })
    }
  }

  /** Authorize every eligible student of a batch. */
  function authorize(batchId: number) {
    return exclusive(async () => {
      for (const i of store.items(batchId).filter(x => x.state === 'eligible')) await authorizeItem(i)
      return batch(batchId)
    })
  }

  // ---- scholarship applications (see applications.ts) ----

  /** The campus's enrolment proof, checked on AcademicAnchor: the program is Terverifikasi and the record is in it. */
  async function verifyEnrolment(program: string, semesterIn: number, record: GradeRecord, proof: Hex[]) {
    const semester = checkSemester(semesterIn)
    if (!dep.programCodes.includes(program)) throw fail(409, `Prodi ${program} tidak terdaftar di jaringan ELISE`)
    const programId = programIdOf(program)
    if ((await statusOf(programId, semester)) !== 'SELARAS') throw fail(409, `Laporan semester ${semester} prodi ini belum terverifikasi`)
    let struct: ReturnType<typeof recordStruct>
    try {
      struct = recordStruct(record)
    } catch {
      throw fail(400, 'record tidak valid')
    }
    const ok = await conn.client.readContract({ ...anchor, functionName: 'verifyRecord', args: [programId, semester, struct, proof] })
    if (!ok) throw fail(409, 'Bukti kampus tidak cocok dengan laporan terverifikasi di jaringan ELISE')
  }

  /**
   * An applicant the funder approved: checked now exactly like a batch row (agreed report via Neo Feeder + chain),
   * added to the window's batch (a new one the first time), and authorized at once.
   */
  function admit(input: {
    batchId: number | null
    fundId: Hex
    semester: number
    nim: string
    wallet: Hex
    golongan: number
    allowance: number
  }) {
    return exclusive(async () => {
      const f = store.fund(input.fundId)
      if (f?.state !== 'created') throw fail(404, 'Dana tidak ditemukan')
      const nim = input.nim.trim().toUpperCase()
      const holder = store.active(f.fund_id, input.semester, nim)
      if (holder) throw fail(409, `Mahasiswa ini sudah disetujui untuk dana dan semester ini (batch #${holder.batch_id})`)
      const vs = await views(input.semester)
      let { decision: d, proof } = await decideWithProof(nim, input.semester, vs)
      if (d.result === 'LULUS' && input.wallet === zeroAddress) {
        d = { ...d, result: 'DITAHAN', reason: REASONS.noWallet, record: null }
        proof = null
      }
      if (d.result !== 'LULUS' || !d.record || !proof) throw fail(409, `Tidak lolos cek data: ${d.reason}`)
      const batchId = input.batchId ?? store.addBatch(f.fund_id, input.semester)
      const id = store.addItem({
        batch_id: batchId,
        fund_id: f.fund_id,
        semester: input.semester,
        nim,
        wallet: input.wallet,
        golongan: input.golongan,
        allowance: input.allowance,
        program: d.program,
        result: d.result,
        reason: d.reason,
        nim_hash: canonical(d.record)[0],
        record: JSON.stringify(d.record),
        proof: JSON.stringify(proof),
        state: 'eligible',
      })
      await authorizeItem(store.item(id) as Item)
      const item = store.item(id) as Item
      return { batchId, item: { id, state: item.state, error: item.error } }
    })
  }

  /** Local and on-chain state of one row (for an approved application). */
  async function itemState(id: number) {
    const i = store.item(id)
    if (!i) return null
    const onChain =
      i.nim_hash && i.state !== 'held' && i.state !== 'eligible' ? (DISBURSEMENT_STATES[(await disbursementOf(i)).state] ?? null) : null
    return { local: i.state, onChain }
  }

  async function cancel(i: Item, reason: string) {
    store.update(i.id, { state: 'cancelling', cancel_reason: reason })
    try {
      const { hash } = await send(conn, account, {
        ...fund,
        functionName: 'cancel',
        args: [i.fund_id, i.semester, i.nim_hash as Hex, reasonHash(reason)],
      })
      store.update(i.id, { state: 'cancelled', cancel_tx: hash })
    } catch (e) {
      if ((await disbursementOf(i)).state === DISBURSEMENT_STATES.indexOf('CANCELLED')) store.update(i.id, { state: 'cancelled' })
      else throw e
    }
  }

  /**
   * Re-check each authorized student right before paying: the program must still be SELARAS and the student still in
   * its agreed report; otherwise cancel on-chain. Then ask the bank to pay UKT (the published tariff) to the campus and
   * the allowance to the student, once per fund, semester and student (deterministic idempotency key).
   */
  function disburse(batchId: number) {
    return exclusive(async () => {
      const b = store.batch(batchId)
      if (!b) throw fail(404, 'Batch tidak ditemukan')
      let vs: ProgramView[] | null = null
      for (const i of store.items(batchId).filter(x => x.state === 'authorized' || x.state === 'paying' || x.state === 'cancelling')) {
        if (i.state === 'cancelling') {
          await cancel(i, i.cancel_reason as string)
          continue
        }
        const onChain = DISBURSEMENT_STATES[(await disbursementOf(i)).state]
        if (onChain === 'CANCELLED') {
          store.update(i.id, { state: 'cancelled' })
          continue
        }
        if (onChain !== 'AUTHORIZED') {
          store.update(i.id, { state: 'paid' })
          continue
        }
        const program = i.program as string
        const programId = programIdOf(program)
        if (i.state === 'authorized') {
          const status = await statusOf(programId, i.semester)
          if (status !== 'SELARAS') {
            await cancel(i, status === 'SELISIH' ? REASONS.discrepancy(program) : REASONS.pending(program))
            continue
          }
          const record = JSON.parse(i.record as string) as GradeRecord
          const stillIn = await conn.client.readContract({
            ...anchor,
            functionName: 'verifyRecord',
            args: [programId, i.semester, recordStruct(record), JSON.parse(i.proof as string) as Hex[]],
          })
          if (!stillIn) {
            vs ??= await views(i.semester)
            const d = decide(i.nim, vs)
            if (d.result !== 'LULUS' || d.program !== program || !d.record || canonical(d.record)[0] !== i.nim_hash) {
              await cancel(i, d.result === 'LULUS' ? REASONS.notAgreed : d.reason)
              continue
            }
          }
        }
        const [tariff, found] = await conn.client.readContract({
          ...fees,
          functionName: 'current',
          args: [programId, academicYearOf(i.semester), FEE_TYPE.UKT, i.golongan],
        })
        if (!found || tariff.amount === 0n) {
          store.update(i.id, { error: 'Tarif UKT prodi ini belum diterbitkan di FeeSchedule' })
          continue
        }
        const key = i.payout_key ?? `kip:${i.fund_id}:${i.semester}:${i.nim}`
        store.update(i.id, { state: 'paying', payout_key: key, error: null })
        const payout = await bank('/payouts', {
          idempotencyKey: key,
          program,
          nim: i.nim,
          semester: i.semester,
          golongan: i.golongan,
          ukt: Number(tariff.amount),
          allowance: i.allowance,
          memo: { fundId: i.fund_id, semesterId: i.semester, nimHash: i.nim_hash },
        })
        store.update(i.id, { state: 'paid', payout: JSON.stringify(payout) })
      }
      return batch(batchId)
    })
  }

  /** On-chain state of each row and, after payout, whether the student has acknowledged. */
  async function batch(batchId: number) {
    const b = store.batch(batchId)
    if (!b) throw fail(404, 'Batch tidak ditemukan')
    const block = await conn.client.getBlock()
    const items = await Promise.all(
      store.items(batchId).map(async i => {
        let onChain: (typeof DISBURSEMENT_STATES)[number] | null = null
        let ack: ReturnType<typeof acknowledgement> = { status: null, dueAt: null }
        let receipt: Hex | null = null
        if (i.nim_hash && i.state !== 'held' && i.state !== 'eligible') {
          const d = await disbursementOf(i)
          onChain = DISBURSEMENT_STATES[d.state] ?? 'NONE'
          ack = acknowledgement(onChain, Number(d.settledAt), Number(block.timestamp), deadline)
          receipt = d.receipt === zeroHash ? null : d.receipt
        }
        return {
          id: i.id,
          nim: i.nim,
          program: i.program,
          result: i.result,
          reason: i.reason,
          wallet: i.wallet,
          golongan: i.golongan,
          allowance: i.allowance,
          nimHash: i.nim_hash,
          state: i.state,
          onChain,
          acknowledgement: ack.status,
          ackDueAt: ack.dueAt,
          receipt,
          cancelReason: i.cancel_reason,
          error: i.error,
        }
      }),
    )
    return { id: b.id, fundId: b.fund_id, semester: b.semester, createdAt: b.created_at, items }
  }

  /** What the student needs to acknowledge: nimHash, the committed amount and its salt. */
  async function disbursement(fundId: string, semesterIn: unknown, nimIn: string) {
    const semester = checkSemester(semesterIn)
    const i = store.active(fundId as Hex, semester, nimIn.trim().toUpperCase())
    if (!i) throw fail(404, 'Pencairan tidak ditemukan')
    const d = await disbursementOf(i)
    return {
      fundId: i.fund_id,
      semester,
      nim: i.nim,
      nimHash: i.nim_hash,
      wallet: i.wallet,
      amount: i.allowance,
      salt: i.salt,
      amountHash: i.amount_hash,
      state: DISBURSEMENT_STATES[d.state],
    }
  }

  /** Every batch with its fund and how many rows are in each local state (no chain reads). */
  const batches = () =>
    store.batches().map(b => ({
      id: b.id,
      fundId: b.fund_id,
      fundCode: b.fund_code,
      fundName: b.fund_name,
      semester: b.semester,
      createdAt: b.created_at,
      counts: {
        total: b.total,
        eligible: b.eligible ?? 0,
        held: b.held ?? 0,
        authorized: b.authorized ?? 0,
        paid: b.paid ?? 0,
        cancelled: b.cancelled ?? 0,
        failed: b.failed ?? 0,
      },
    }))

  /**
   * A student's disbursements that reached the chain, with what they need to sign an acknowledgement: nimHash, the
   * committed amount and its salt, the recipient wallet, and the bank transfer that paid the allowance.
   */
  async function studentDisbursements(nimIn: string) {
    const nim = nimIn.trim().toUpperCase()
    const block = await conn.client.getBlock()
    const funds = new Map(store.funds().map(f => [f.fund_id, f]))
    return Promise.all(
      store.ofStudent(nim).map(async i => {
        const d = await disbursementOf(i)
        const onChain = DISBURSEMENT_STATES[d.state] ?? 'NONE'
        const ack = acknowledgement(onChain, Number(d.settledAt), Number(block.timestamp), deadline)
        const payout = i.payout ? (JSON.parse(i.payout) as { transfer?: { id?: number } | null }) : null
        return {
          fundId: i.fund_id,
          fundCode: funds.get(i.fund_id)?.code ?? null,
          fundName: funds.get(i.fund_id)?.name ?? null,
          semester: i.semester,
          nim: i.nim,
          program: i.program,
          nimHash: i.nim_hash,
          /** the salt of the student's scholarship record, so a receipt of this disbursement can prove nimHash belongs to the NIM */
          nimSalt: i.record ? (JSON.parse(i.record) as GradeRecord).salt : null,
          wallet: i.wallet,
          amount: i.allowance,
          salt: i.salt,
          amountHash: i.amount_hash,
          state: onChain,
          acknowledgement: ack.status,
          ackDueAt: ack.dueAt,
          settledAt: Number(d.settledAt) || null,
          acknowledgedAt: Number(d.acknowledgedAt) || null,
          receipt: d.receipt === zeroHash ? null : d.receipt,
          transferSettlementId: payout?.transfer?.id ?? null,
          cancelReason: i.cancel_reason,
        }
      }),
    )
  }

  /**
   * Relay the student's Acknowledge signature (EIP-712, made in their own wallet). This service only pays the gas:
   * EducationFund checks the signer is the disbursement's recipient and compares the commitments.
   */
  function acknowledge(fundId: string, semesterIn: unknown, nimIn: string, receivedHashIn: unknown, signatureIn: unknown) {
    const semester = checkSemester(semesterIn)
    if (typeof receivedHashIn !== 'string' || !HEX32.test(receivedHashIn)) throw fail(400, 'receivedHash tidak valid')
    if (typeof signatureIn !== 'string' || !SIGNATURE.test(signatureIn)) throw fail(400, 'Tanda tangan tidak valid')
    const i = store.active(fundId as Hex, semester, nimIn.trim().toUpperCase())
    if (!i?.nim_hash) throw fail(404, 'Pencairan tidak ditemukan')
    const receivedHash = receivedHashIn as Hex
    const signature = signatureIn as Hex
    const nimHash = i.nim_hash
    return exclusive(async () => {
      const d = await disbursementOf(i)
      if (DISBURSEMENT_STATES[d.state] !== 'SETTLED') throw fail(409, 'Dana ini belum dicairkan bank atau sudah dikonfirmasi')
      const signer = await recoverTypedDataAddress({
        domain: fundDomain(config.chainId, dep.fund),
        types: ACKNOWLEDGE_TYPES,
        primaryType: 'Acknowledge',
        message: { fundId: i.fund_id, semesterId: semester, nimHash, receivedHash },
        signature,
      })
      if (!isAddressEqual(signer, d.recipient)) throw fail(400, `Tanda tangan bukan dari dompet penerima (${d.recipient})`)
      const { r, s, v, yParity } = parseSignature(signature)
      await send(conn, account, {
        ...fund,
        functionName: 'acknowledge',
        args: [i.fund_id, semester, nimHash, receivedHash, Number(v ?? BigInt(yParity + 27)), r, s],
      })
      return disbursement(i.fund_id, semester, i.nim)
    })
  }

  return {
    address: account.address,
    check,
    createFund,
    funds: () => store.funds(),
    createBatch,
    authorize,
    disburse,
    batch,
    batches,
    disbursement,
    studentDisbursements,
    acknowledge,
    store,
    verifyEnrolment,
    admit,
    itemState,
    close: () => store.close(),
  }
}

export type Kip = ReturnType<typeof createKip>

/** Routes a student may use for their own NIM: read one disbursement, list theirs, relay their acknowledgement. */
const STUDENT_ROUTE = /^\/disbursements\/[^/]+\/[^/]+\/([^/]+)(\/acknowledge)?$/
const ownNimOf = (method: string, path: string, query: string | undefined) => {
  if (method === 'GET' && path === '/disbursements') return query ?? null
  const m = STUDENT_ROUTE.exec(path)
  if (!m || (method === 'GET') === !!m[2] || (method !== 'GET' && method !== 'POST')) return undefined
  return decodeURIComponent(m[1] as string)
}

export function createApp(config: Config) {
  assertSecret(config.auth?.secret) // before any store opens
  const { secret } = config.auth
  const kip = createKip(config)
  const applications = createApplications({
    dataDir: config.dataDir,
    filesKey: config.filesKey,
    ops: {
      fund: fundId => kip.store.fund(fundId.toLowerCase()) ?? kip.store.fund(fundId),
      verifyEnrolment: kip.verifyEnrolment,
      admit: kip.admit,
      itemState: kip.itemState,
    },
  })
  const app = new Hono<{ Variables: { claims: ServiceClaims } }>()
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    const status = e instanceof KipError || e instanceof ApplicationError ? e.status : 500
    return c.json({ error: e.message, revert: revertName(e) ?? null }, status)
  })
  // Puslapdik's API is for pemerintah (except relaying acknowledgements, which only the student does); a student may
  // only read and acknowledge their own disbursements
  app.use('*', async (c, next) => {
    if (c.req.method === 'GET' && c.req.path === '/health') return next()
    const k = authenticate(c.req.header('authorization'), { secret, audience: KIP_AUDIENCE })
    c.set('claims', k)
    // scholarship applications: students, campus staff and government; each route decides (applications.ts)
    if (/^\/(windows|applications)(\/|$)/.test(c.req.path)) return next()
    const own = ownNimOf(c.req.method, c.req.path, c.req.query('nim'))
    const acknowledging = c.req.method === 'POST' && own !== undefined
    const isOwn = (nim: string | null | undefined) =>
      k.role === 'mahasiswa' && (nim === null || (nim ?? '').trim().toUpperCase() === k.nim?.toUpperCase())
    if (acknowledging ? !isOwn(own) : !(k.role === 'pemerintah' || (own !== undefined && isOwn(own))))
      throw forbidden('Hanya Pemerintah (Puslapdik) atau mahasiswa yang bersangkutan')
    return next()
  })
  app.get('/health', c => c.json({ ok: true, address: kip.address }))
  app.post('/check', async c => {
    const b = await body(c)
    return c.json(await kip.check(b.semester, b.nims))
  })
  app.post('/funds', async c => {
    const b = await body(c)
    return c.json(await kip.createFund(b.code, b.name), 201)
  })
  app.get('/funds', c => c.json(kip.funds()))
  app.post('/batches', async c => {
    const b = await body(c)
    return c.json(await kip.createBatch(b.fundId, b.semester, b.students), 201)
  })
  app.get('/batches', c => c.json(kip.batches()))
  app.get('/batches/:id', async c => c.json(await kip.batch(Number(c.req.param('id')))))
  app.post('/batches/:id/authorize', async c => c.json(await kip.authorize(Number(c.req.param('id')))))
  app.post('/batches/:id/disburse', async c => c.json(await kip.disburse(Number(c.req.param('id')))))
  app.get('/disbursements', async c => {
    const k = c.get('claims')
    const nim = k.role === 'mahasiswa' ? (k.nim as string) : c.req.query('nim')
    if (!nim) throw fail(400, 'nim wajib')
    return c.json(await kip.studentDisbursements(nim))
  })
  app.post('/disbursements/:fundId/:semester/:nim/acknowledge', async c => {
    const b = await body(c)
    return c.json(
      await kip.acknowledge(c.req.param('fundId'), Number(c.req.param('semester')), c.req.param('nim'), b.receivedHash, b.signature),
    )
  })
  app.get('/disbursements/:fundId/:semester/:nim', async c =>
    c.json(await kip.disbursement(c.req.param('fundId'), Number(c.req.param('semester')), c.req.param('nim'))),
  )
  mountApplications(app, applications)
  return {
    app,
    kip,
    applications,
    close: () => {
      applications.close()
      kip.close()
    },
  }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    funderKey: need(env, 'FUNDER_KEY') as Hex,
    feederUrl: need(env, 'FEEDER_URL'),
    feederUsername: env.FEEDER_USERNAME?.trim() || undefined,
    feederPassword: need(env, 'FEEDER_PASSWORD'),
    bankUrl: need(env, 'BANK_URL'),
    bankApiKey: env.BANK_API_KEY?.trim() || undefined,
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    ackDeadlineSec: env.ACK_DEADLINE_SEC ? Number(env.ACK_DEADLINE_SEC) : undefined,
    auth: { secret: secretFromEnv(env, 'kip-service') },
    filesKey: env.FILES_KEY?.trim() || undefined,
    port: Number(env.PORT ?? 4140),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`kip-service di http://${i.address}:${i.port}`),
  )
}
