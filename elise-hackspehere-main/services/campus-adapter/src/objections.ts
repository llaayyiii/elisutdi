// Student objections (keberatan) about a grade. The student's wallet signs FileObjection (EIP-712) in the browser; this
// service only relays the signature to ObjectionRegistry, paying the gas with the campus key, and keeps the objection
// text. On-chain there is only what the registry stores: the program, semester, kind, the student's NIM hash salted
// for objections only (subject: derived from the semester salt, never the NIM hash of the grade leaves a diploma or
// grade proof discloses), the student's objection-only wallet address, the hash of the statement (evidenceHash) and every state change with its hash. Campus
// answers (respond, resolve) are written with this program's campus key; their text stays here, keyed by its hash.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  type Connection,
  type ConsortiumDeployment,
  OBJECTION_STATE,
  type ObjectionState,
  objectionOverdue,
  objectionRegistryAbi,
  revertName,
  send,
} from '@elise/chain'
import { contextSalt, nimHash, objectionStatementHash, objectionText } from '@elise/hashing'
import { FILE_OBJECTION_TYPES, OBJECTION_KIND, objectionDomain } from '@elise/hashing/typed-data'
import { forbidden, ServiceAuthError, type ServiceClaims } from '@elise/service-auth'
import type { Context, Hono } from 'hono'
import {
  encodeAbiParameters,
  getAddress,
  type Hex,
  isAddress,
  isAddressEqual,
  keccak256,
  parseAbiParameters,
  parseEventLogs,
  parseSignature,
  recoverTypedDataAddress,
  zeroHash,
} from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import type { guards } from './auth.ts'
import type { siakadClient } from './clients.ts'
import { fail } from './errors.ts'
import { randomHex32 } from './store.ts'

export const OBJECTION_TEXT_MIN = 10
export const OBJECTION_TEXT_MAX = 2000
export const OUTCOMES = ['DITERIMA', 'DITOLAK'] as const
export type Outcome = (typeof OUTCOMES)[number]

const RESPONSE_DOMAIN = 'ELISE/keberatan/tanggapan/v1'
const OUTCOME_DOMAIN = 'ELISE/keberatan/hasil/v1'
const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/

/** Hash of the campus's answer, bound to the program and the objection so it can't be replayed elsewhere. */
export const responseHash = (programId: Hex, id: number, text: string) =>
  keccak256(encodeAbiParameters(parseAbiParameters('string, bytes32, uint256, string'), [RESPONSE_DOMAIN, programId, BigInt(id), text]))
/** Hash of the outcome (accepted or rejected) and its explanation. */
export const outcomeHash = (programId: Hex, id: number, outcome: Outcome, text: string) =>
  keccak256(
    encodeAbiParameters(parseAbiParameters('string, bytes32, uint256, string, string'), [
      OUTCOME_DOMAIN,
      programId,
      BigInt(id),
      outcome,
      text,
    ]),
  )

type Row = {
  id: number
  objection_id: number | null
  nim: string
  semester: number
  course_code: string
  course_name: string
  student: Hex
  subject: Hex
  evidence_hash: Hex
  statement_salt: Hex
  text: string
  document: Hex | null
  nonce: number
  state: 'filing' | 'filed' | 'failed'
  file_tx: Hex | null
  error: string | null
  created_at: string
}
type StepRow = {
  data_hash: Hex
  objection_id: number
  action: 'respond' | 'resolve'
  outcome: Outcome | null
  text: string
  tx: Hex | null
}

function openDb(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'objections.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`create table if not exists objections(
    id integer primary key autoincrement, objection_id integer unique, nim text not null, semester integer not null,
    course_code text not null, course_name text not null, student text not null, subject text not null,
    evidence_hash text not null, statement_salt text not null, text text not null, document text, nonce integer not null,
    state text not null, file_tx text, error text, created_at text not null, unique(student, nonce))`)
  db.exec(`create table if not exists steps(
    data_hash text primary key, objection_id integer not null, action text not null, outcome text, text text not null,
    tx text, created_at text not null)`)
  return db
}

export type ObjectionStep = {
  state: ObjectionState
  by: Hex
  /** who wrote it, as far as this campus can tell */
  actor: 'mahasiswa' | 'kampus' | 'lain'
  at: number
  dataHash: Hex
  /** the text behind dataHash, when this campus holds it */
  text: string | null
  outcome: Outcome | null
  tx: Hex | null
}

export type ObjectionView = {
  id: number
  /** null for an objection filed on-chain through another relayer, whose text this campus doesn't hold */
  nim: string | null
  semester: number
  courseCode: string | null
  courseName: string | null
  kind: number
  state: ObjectionState
  overdue: boolean
  student: Hex
  subject: Hex
  evidenceHash: Hex
  text: string | null
  document: Hex | null
  /** the stored text and salt hash to the on-chain evidenceHash */
  statementOk: boolean | null
  outcome: Outcome | null
  filedAt: number
  updatedAt: number
  fileTx: Hex | null
  trail: ObjectionStep[]
}

export type ObjectionDeps = {
  program: string
  programId: Hex
  account: PrivateKeyAccount
  conn: Connection
  dep: ConsortiumDeployment
  dataDir: string
  siakad: ReturnType<typeof siakadClient>
  /** the per-student salt of a semester's report; the subject is salted from it for objections (contextSalt) */
  saltFor: (semester: number, nim: string) => Hex
  /** the campus's single write queue */
  exclusive: <T>(job: () => Promise<T>) => Promise<T>
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

function checkText(v: unknown, what: string) {
  const text = objectionText(str(v))
  if (text.length < OBJECTION_TEXT_MIN) throw fail(400, `${what} minimal ${OBJECTION_TEXT_MIN} karakter`)
  if (text.length > OBJECTION_TEXT_MAX) throw fail(400, `${what} maksimal ${OBJECTION_TEXT_MAX} karakter`)
  return text
}

function checkId(v: unknown) {
  const id = Number(v)
  if (!Number.isInteger(id) || id < 0) throw fail(404, 'Keberatan tidak ditemukan')
  return id
}

/** What the student signs, built from the request: the same input always gives the same message. */
type Filing = {
  semester: number
  course: string
  text: string
  document: Hex
  wallet: Hex
}

function filingInput(b: Record<string, unknown>): Filing {
  const semester = Number(b.semester)
  if (!Number.isInteger(semester) || semester <= 0 || semester > 0xffffffff) throw fail(400, 'semester tidak valid')
  const course = str(b.course).trim().toUpperCase()
  if (!course || course.length > 40) throw fail(400, 'Mata kuliah wajib dipilih')
  const text = checkText(b.text, 'Alasan keberatan')
  const doc = b.document === undefined || b.document === null || b.document === '' ? zeroHash : str(b.document)
  if (!HEX32.test(doc)) throw fail(400, 'Hash dokumen pendukung harus SHA-256 (0x + 64 hex)')
  if (!isAddress(str(b.wallet), { strict: false })) throw fail(400, 'Dompet terdaftar mahasiswa wajib (daftarkan dompet di portal dulu)')
  return { semester, course, text, document: doc.toLowerCase() as Hex, wallet: getAddress(str(b.wallet)) }
}

export function createObjections(d: ObjectionDeps) {
  const db = openDb(d.dataDir)
  const reg = { address: d.dep.objections, abi: objectionRegistryAbi } as const
  const domain = objectionDomain(d.dep.chainId, d.dep.objections)
  const now = async () => Number((await d.conn.client.getBlock()).timestamp)
  const onChain = (id: number) => d.conn.client.readContract({ ...reg, functionName: 'objection', args: [BigInt(id)] })
  const trailOf = (id: number) => d.conn.client.readContract({ ...reg, functionName: 'trail', args: [BigInt(id)] })
  const nonceOf = (wallet: Hex) => d.conn.client.readContract({ ...reg, functionName: 'nonces', args: [wallet] })

  const rowById = (id: number) => db.prepare('select * from objections where objection_id = ?').get(id) as Row | undefined
  const rowsOf = (nim?: string) =>
    (nim
      ? db.prepare("select * from objections where nim = ? and state != 'failed' order by id desc").all(nim)
      : db.prepare("select * from objections where state != 'failed' order by id desc").all()) as Row[]
  const stepOf = (hash: Hex) => db.prepare('select * from steps where data_hash = ?').get(hash) as StepRow | undefined

  async function course(nim: string, semester: number, code: string) {
    const student = await d.siakad.student(d.program, nim)
    const g = student.grades.find(x => x.semester === semester && x.courseCode.toUpperCase() === code)
    if (!g) throw fail(404, `Nilai ${code} semester ${semester} tidak ada di SIAKAD untuk mahasiswa ini`)
    return g
  }

  /** An objection on the same grade that is still open (not RESOLVED, not failed). */
  async function openOn(nim: string, semester: number, code: string) {
    const rows = db
      .prepare("select * from objections where nim = ? and semester = ? and course_code = ? and state != 'failed'")
      .all(nim, semester, code) as Row[]
    for (const r of rows) {
      if (r.objection_id === null) return r
      if (OBJECTION_STATE[(await onChain(r.objection_id)).state] !== 'RESOLVED') return r
    }
    return undefined
  }

  const message = (f: Filing, nim: string, salt: Hex, nonce: bigint) => ({
    student: f.wallet,
    programId: d.programId,
    semesterId: f.semester,
    kind: OBJECTION_KIND.GRADE,
    subject: nimHash(nim, contextSalt(d.saltFor(f.semester, nim), 'objection')),
    evidenceHash: objectionStatementHash({ courseCode: f.course, text: f.text, document: f.document, salt }),
    nonce,
  })

  /**
   * What the student's wallet signs for one grade: the FileObjection message with a fresh statement salt and the
   * wallet's current nonce. Nothing is stored; the same fields come back with the signature.
   */
  async function draft(nim: string, b: Record<string, unknown>) {
    const f = filingInput(b)
    await course(nim, f.semester, f.course)
    if (await openOn(nim, f.semester, f.course)) throw fail(409, 'Keberatan untuk nilai ini masih berjalan')
    const salt = randomHex32()
    const m = message(f, nim, salt, await nonceOf(f.wallet))
    return {
      domain: { chainId: d.dep.chainId, verifyingContract: d.dep.objections },
      message: { ...m, nonce: m.nonce.toString() },
      statementSalt: salt,
    }
  }

  /** Adopts a filing whose transaction landed but was never recorded here (crash or lost receipt). */
  async function settle(r: Row) {
    if ((await nonceOf(r.student)) <= BigInt(r.nonce)) return
    const ids = await d.conn.client.readContract({ ...reg, functionName: 'objectionsBy', args: [r.student] })
    for (const id of ids) {
      const n = Number(id)
      if (rowById(n)) continue
      const o = await onChain(n)
      if (o.evidenceHash === r.evidence_hash && o.subject === r.subject) {
        db.prepare("update objections set objection_id = ?, state = 'filed', error = null where id = ?").run(n, r.id)
        return
      }
    }
    db.prepare("update objections set state = 'failed', error = 'tidak pernah tercatat' where id = ?").run(r.id)
  }

  /**
   * Relays the student's signed filing. The subject comes from the NIM in the service token (never from the request),
   * the signer must be the wallet the student registered, and the nonce must still be unused. The text is stored
   * before the transaction is sent.
   */
  function file(nim: string, b: Record<string, unknown>) {
    const f = filingInput(b)
    const salt = str(b.statementSalt)
    if (!HEX32.test(salt)) throw fail(400, 'statementSalt tidak valid')
    const signature = str(b.signature)
    if (!SIGNATURE.test(signature)) throw fail(400, 'Tanda tangan tidak valid')
    if (!/^\d{1,30}$/.test(str(b.nonce))) throw fail(400, 'nonce tidak valid')
    const nonce = BigInt(str(b.nonce))
    return d.exclusive(async () => {
      const g = await course(nim, f.semester, f.course)
      const m = message(f, nim, salt as Hex, nonce)
      const signer = await recoverTypedDataAddress({
        domain,
        types: FILE_OBJECTION_TYPES,
        primaryType: 'FileObjection',
        message: m,
        signature: signature as Hex,
      }).catch(() => null)
      if (!signer || !isAddressEqual(signer, f.wallet)) throw fail(400, 'Tanda tangan bukan dari dompet terdaftar mahasiswa ini')
      if ((await nonceOf(f.wallet)) !== nonce) throw fail(409, 'Tanda tangan ini sudah dipakai; ajukan ulang')
      if (await openOn(nim, f.semester, f.course)) throw fail(409, 'Keberatan untuk nilai ini masih berjalan')

      const row = db
        .prepare(`insert into objections(nim, semester, course_code, course_name, student, subject, evidence_hash, statement_salt,
          text, document, nonce, state, created_at) values (?,?,?,?,?,?,?,?,?,?,?, 'filing', ?)`)
        .run(
          nim,
          f.semester,
          f.course,
          g.courseName,
          f.wallet,
          m.subject,
          m.evidenceHash,
          salt,
          f.text,
          f.document === zeroHash ? null : f.document,
          Number(nonce),
          new Date().toISOString(),
        )
      const rowId = Number(row.lastInsertRowid)
      try {
        const sig = parseSignature(signature as Hex)
        const v = Number(sig.v ?? BigInt(sig.yParity + 27))
        const { hash, receipt } = await send(d.conn, d.account, {
          ...reg,
          functionName: 'file',
          args: [
            {
              student: m.student,
              programId: m.programId,
              semesterId: m.semesterId,
              kind: m.kind,
              subject: m.subject,
              evidenceHash: m.evidenceHash,
            },
            v,
            sig.r,
            sig.s,
          ],
        })
        const [ev] = parseEventLogs({ abi: objectionRegistryAbi, eventName: 'ObjectionFiled', logs: receipt.logs })
        if (!ev) throw new Error(`file ${hash} tanpa event ObjectionFiled`)
        const id = Number(ev.args.id)
        db.prepare("update objections set objection_id = ?, state = 'filed', file_tx = ? where id = ?").run(id, hash, rowId)
        return view(id, await now())
      } catch (e) {
        const name = revertName(e)
        db.prepare("update objections set state = 'failed', error = ? where id = ?").run(name ?? (e as Error).message, rowId)
        if (name === 'BadSignature') throw fail(400, 'Tanda tangan ditolak kontrak')
        if (name === 'AnchorPaused') throw fail(409, 'Pencatatan sedang dihentikan sementara (anchor di-pause)')
        throw e
      }
    })
  }

  async function view(id: number, t: number): Promise<ObjectionView> {
    const [o, trail] = await Promise.all([onChain(id), trailOf(id)])
    const r = rowById(id)
    const state = OBJECTION_STATE[o.state] ?? 'NONE'
    const steps: ObjectionStep[] = trail.map(s => {
      const st = OBJECTION_STATE[s.state] ?? 'NONE'
      const known = st === 'FILED' ? null : stepOf(s.dataHash)
      return {
        state: st,
        by: s.by,
        actor: isAddressEqual(s.by, o.student) ? 'mahasiswa' : isAddressEqual(s.by, d.account.address) ? 'kampus' : 'lain',
        at: Number(s.at),
        dataHash: s.dataHash,
        text: st === 'FILED' ? (r?.text ?? null) : (known?.text ?? null),
        outcome: known?.outcome ?? null,
        tx: st === 'FILED' ? (r?.file_tx ?? null) : (known?.tx ?? null),
      }
    })
    return {
      id,
      nim: r?.nim ?? null,
      semester: o.semesterId,
      courseCode: r?.course_code ?? null,
      courseName: r?.course_name ?? null,
      kind: o.kind,
      state,
      overdue: objectionOverdue(state, Number(o.updatedAt), t),
      student: o.student,
      subject: o.subject,
      evidenceHash: o.evidenceHash,
      text: r?.text ?? null,
      document: r?.document ?? null,
      statementOk: r
        ? objectionStatementHash({ courseCode: r.course_code, text: r.text, document: r.document ?? zeroHash, salt: r.statement_salt }) ===
          o.evidenceHash
        : null,
      outcome: state === 'RESOLVED' ? (steps.at(-1)?.outcome ?? null) : null,
      filedAt: Number(o.filedAt),
      updatedAt: Number(o.updatedAt),
      fileTx: r?.file_tx ?? null,
      trail: steps,
    }
  }

  /**
   * Objections with their on-chain state, newest first. Staff see every objection of the program on-chain (also those
   * relayed by someone else, without text); a student sees their own.
   */
  async function list(nim?: string): Promise<ObjectionView[]> {
    for (const r of db.prepare("select * from objections where state = 'filing'").all() as Row[]) await settle(r)
    const ids = new Set(rowsOf(nim).map(r => r.objection_id as number))
    if (!nim)
      for (const id of await d.conn.client.readContract({ ...reg, functionName: 'objectionsOf', args: [d.programId] })) ids.add(Number(id))
    const t = await now()
    const out = await Promise.all([...ids].map(id => view(id, t)))
    return out.sort((a, b) => b.id - a.id)
  }

  /** An objection of this program, as it stands on-chain. */
  async function own(idIn: unknown) {
    const id = checkId(idIn)
    if (id >= Number(await d.conn.client.readContract({ ...reg, functionName: 'objectionCount' })))
      throw fail(404, 'Keberatan tidak ditemukan')
    const o = await onChain(id)
    if (o.programId !== d.programId) throw fail(404, 'Keberatan tidak ditemukan di prodi ini')
    return { id, state: OBJECTION_STATE[o.state] ?? 'NONE' }
  }

  /** Stores the text under its hash, sends the transition with the campus key, records the transaction. */
  async function transition(id: number, action: StepRow['action'], hash: Hex, text: string, outcome: Outcome | null) {
    db.prepare('insert or ignore into steps(data_hash, objection_id, action, outcome, text, created_at) values (?,?,?,?,?,?)').run(
      hash,
      id,
      action,
      outcome,
      text,
      new Date().toISOString(),
    )
    try {
      const { hash: tx } = await send(d.conn, d.account, { ...reg, functionName: action, args: [BigInt(id), hash] })
      db.prepare('update steps set tx = ? where data_hash = ?').run(tx, hash)
    } catch (e) {
      const name = revertName(e)
      if (name === 'BadState') throw fail(409, 'Status keberatan sudah berubah; muat ulang halaman')
      if (name === 'NotAllowed') throw fail(403, 'Kunci kampus ini tidak berwenang atas keberatan tersebut')
      if (name === 'AnchorPaused') throw fail(409, 'Pencatatan sedang dihentikan sementara (anchor di-pause)')
      throw e
    }
    return view(id, await now())
  }

  /** The campus answers a FILED objection, once. */
  function respond(idIn: unknown, textIn: unknown) {
    const text = checkText(textIn, 'Tanggapan')
    return d.exclusive(async () => {
      const { id, state } = await own(idIn)
      if (state !== 'FILED') throw fail(409, 'Keberatan ini sudah ditanggapi atau selesai')
      return transition(id, 'respond', responseHash(d.programId, id, text), text, null)
    })
  }

  /**
   * The campus closes an objection it still holds (FILED or RESPONDED) as accepted or rejected. An accepted grade
   * objection is fixed through the usual path: change the grade in SIAKAD and report the semester again with a reason.
   */
  function resolve(idIn: unknown, outcomeIn: unknown, textIn: unknown) {
    const outcome = str(outcomeIn).toUpperCase() as Outcome
    if (!OUTCOMES.includes(outcome)) throw fail(400, 'Hasil harus DITERIMA atau DITOLAK')
    const text = checkText(textIn, 'Penjelasan hasil')
    return d.exclusive(async () => {
      const { id, state } = await own(idIn)
      if (state === 'ESCALATED') throw fail(409, 'Keberatan ini sudah dieskalasi; hanya PDDikti yang bisa menyelesaikannya')
      if (state !== 'FILED' && state !== 'RESPONDED') throw fail(409, 'Keberatan ini sudah selesai')
      return transition(id, 'resolve', outcomeHash(d.programId, id, outcome, text), text, outcome)
    })
  }

  /** One objection; the caller checks who may see it. */
  async function one(idIn: unknown) {
    const { id } = await own(idIn)
    return view(id, await now())
  }

  return { draft, file, list, one, respond, resolve, close: () => db.close() }
}

export type Objections = ReturnType<typeof createObjections>

/** The NIM of a student of this program from the verified token; anyone else is refused. */
function studentNim(c: Context, program: string) {
  const k = c.get('claims') as ServiceClaims | undefined
  if (!k) throw new ServiceAuthError(401, 'Token layanan wajib (Authorization: Bearer)')
  if (k.role === 'mahasiswa' && k.program === program && k.nim) return k.nim
  throw forbidden('Hanya mahasiswa prodi ini yang dapat mengajukan keberatan atas nilainya sendiri')
}

const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>

export function mountObjections(app: Hono, objections: Objections, may: ReturnType<typeof guards>, program: string) {
  app.post('/objections/draft', async c => c.json(await objections.draft(studentNim(c, program), await body(c))))
  app.post('/objections', async c => c.json(await objections.file(studentNim(c, program), await body(c)), 201))
  app.get('/objections', async c => {
    const scope = may.listScope(c)
    return c.json(await objections.list(scope === 'all' ? undefined : scope.nim))
  })
  app.get('/objections/:id', async c => {
    const scope = may.listScope(c)
    const o = await objections.one(c.req.param('id'))
    if (scope !== 'all' && o.nim !== scope.nim) throw forbidden()
    return c.json(o)
  })
  app.post('/objections/:id/respond', async c => {
    may.admin(c)
    const b = await body(c)
    return c.json(await objections.respond(c.req.param('id'), b.text))
  })
  app.post('/objections/:id/resolve', async c => {
    may.admin(c)
    const b = await body(c)
    return c.json(await objections.resolve(c.req.param('id'), b.outcome, b.text))
  })
}
