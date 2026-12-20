// Campus adapter: one instance per campus program, holding only that campus's ISSUER key.
// Report = SIAKAD snapshot → Merkle tree → Neo Feeder → commitRoot(seal). Reveal once PDDikti has sealed too.
// Diploma = transcript from agreed reports → VC v2 signed by the campus key → DiplomaSBT.mint with the YUDISIUM proof.
// Student card (KTM) = SIAKAD profile + registered wallet → salted field digests signed by the campus key →
// StudentCardRegistry.issue with the student's reserved KTM record from an agreed report.
// Documents = file checked and encrypted at the campus → SHA-256 + kind recorded in DocumentRegistry (see documents.ts).
// Every route but /health needs a short-lived service token from the portal (see auth.ts).
import { randomUUID } from 'node:crypto'
import {
  academicAnchorAbi,
  type ConsortiumDeployment,
  chainFor,
  diplomaSBTAbi,
  programIdOf,
  revertName,
  rpcTransport,
  STATUS,
  send,
} from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { type CourseDisclosure, type DiplomaPackage, type DiplomaVC, type GraduationProof, vcHash, withProof } from '@elise/credentials'
import { reportStatusLabel } from '@elise/credentials/labels'
import { buildTree, type GradeRecord, isCourseRecord, leafHash, proofFor, reportedRecordCount, sealOf } from '@elise/hashing'
import {
  ANCHORING_AUDIENCE,
  assertSecret,
  ServiceAuthError,
  type ServiceClaims,
  secretFromEnv,
  signServiceToken,
} from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { createPublicClient, getAddress, type Hex, isAddress, keccak256, type PublicClient, parseEventLogs, toHex, zeroHash } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type AuthConfig, guards, serviceAuth } from './auth.ts'
import { createCards, mountCards } from './cards.ts'
import { feederClient, siakadClient } from './clients.ts'
import { type AgreedReport, buildTranscript, diplomaVc, transcriptSemesters } from './diploma.ts'
import { chainNotary, changedGrades, createDocuments, filesKeyFrom, mountDocuments } from './documents.ts'
import { enrolmentProof } from './enrolment.ts'
import { fail } from './errors.ts'
import { createFees, mountFees } from './fees.ts'
import {
  checkRows,
  csvDigest,
  type ImportContext,
  MAX_CSV_BYTES,
  MAX_SEMESTERS,
  openImportLog,
  parseGradeCsv,
  summarize,
  toImportRows,
} from './grade-import.ts'
import { createObjections, mountObjections } from './objections.ts'
import { createPayments, mountBankCallback, mountPayments, type PaymentsOptions, paymentsFromEnv } from './payments.ts'
import { createPhotos, mountPhotos } from './photos.ts'
import { buildSnapshot } from './snapshot.ts'
import { type Diploma, openStore, type Report, randomHex32 } from './store.ts'

export type { AuthConfig } from './auth.ts'
export { type CardSummary, cardValues, findEnrolment, semesterEnd, validityFrom } from './cards.ts'
export { buildTranscript, diplomaVc, transcriptSemesters } from './diploma.ts'
export { createDocuments, type Documents, MAX_FILE_BYTES, mountDocuments, type Notary, sniffType } from './documents.ts'
export { type EnrolmentProof, enrolmentProof } from './enrolment.ts'
export { createFees, type Tariff } from './fees.ts'
export { CSV_COLUMNS, checkRows, csvDigest, type ImportPreview, letterFor, MAX_CSV_BYTES, MAX_ROWS, parseGradeCsv } from './grade-import.ts'
export { type ObjectionView, outcomeHash, responseHash } from './objections.ts'
export { createPayments, type PaymentsOptions } from './payments.ts'
export { createPhotos, imageSize, MAX_PHOTO_BYTES, type PhotoView, photoProblem } from './photos.ts'
export { buildSnapshot } from './snapshot.ts'
export { openStore } from './store.ts'

export type Config = {
  campusKey: Hex
  programCode: string
  siakadUrl: string
  feederUrl: string
  /** Feeder account; defaults to the program code */
  feederUsername?: string
  feederPassword: string
  rpcUrl: string
  chainId: number
  /** path to contracts/deployments/consortium-<chainId>.json, or its parsed content */
  deployment: string | ConsortiumDeployment
  /** ':memory:' for tests */
  dataDir: string
  /** receipt/block polling of the RPC client (viem default 4000 ms; a local anvil can use ~100) */
  rpcPollMs?: number
  /** shown on diplomas as issuer and awarding body; defaults to the program code */
  campusName?: string
  /** degree title on diplomas, e.g. "Sarjana Komputer (S1 Informatika)"; defaults to the program code */
  programTitle?: string
  /** secret shared with the portal for service tokens (required) */
  auth: AuthConfig
  /** FILES_KEY: at least 32 bytes; encrypts uploaded documents at rest. Without it the document routes answer 503. */
  filesKey?: string
  /**
   * anchoring-job and this campus's anchor-request secret: after a diploma or KTM is issued, renewed or revoked the
   * campus asks for an anchor so the change is provable from the public chain soon (best effort; never blocks the write)
   */
  anchoring?: { url: string; secret: string }
  /** this program's token for SIAKAD's bulk grade import (SIAKAD_IMPORT_TOKEN); without it the import routes answer 503 */
  siakadImportToken?: string
  /**
   * The program was registered by the council after the deployment file was written (PROGRAM_ONBOARDED=1), so it is
   * not in its programCodes; the chain is checked at start instead.
   */
  onboarded?: boolean
}

/** Writes whose result the public verifier proves against an anchored block (diplomas and KTMs). */
export const ANCHORED_WRITES = /^\/(diplomas(\/[^/]+\/revoke)?|cards(\/[^/]+\/(renew|revoke))?)$/

/** POST /anchor/request at anchoring-job with a token signed by this campus's request secret. Never throws. */
export async function requestAnchor(anchoring: { url: string; secret: string }, program: string, fetcher: typeof fetch = fetch) {
  try {
    const token = signServiceToken(anchoring.secret, { sub: 'campus-adapter', role: 'admin', program, aud: ANCHORING_AUDIENCE })
    const res = await fetcher(`${anchoring.url.replace(/\/+$/, '')}/anchor/request`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) console.error(`permintaan anchor ditolak (HTTP ${res.status})`)
    return res.ok
  } catch (e) {
    console.error(`permintaan anchor gagal: ${(e as Error).message}`)
    return false
  }
}

export const reasonHashOf = (reason: string) => (reason ? keccak256(toHex(reason)) : zeroHash)
const ZERO = zeroHash as Hex

/** Runs async jobs one at a time, so two writes never race for the same nonce or round. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

function checkSemester(semester: unknown): number {
  if (!Number.isInteger(semester) || (semester as number) <= 0 || (semester as number) > 0xffffffff) throw fail(400, 'semester tidak valid')
  return semester as number
}

export function createCampus(config: Config) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
  if (!dep.programCodes.includes(config.programCode) && !config.onboarded)
    throw new Error(`prodi ${config.programCode} tidak ada di deployment (prodi yang didaftarkan dewan sesudahnya: PROGRAM_ONBOARDED=1)`)
  const program = config.programCode
  const programId = programIdOf(program)
  const account = privateKeyToAccount(config.campusKey)
  // same as @elise/chain connect(), plus a configurable polling interval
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
  const siakad = siakadClient(config.siakadUrl, config.siakadImportToken)
  const imports = openImportLog(config.dataDir)
  const feeder = feederClient(config.feederUrl, config.feederUsername ?? program, config.feederPassword)
  const exclusive = serial()

  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  const round = (semester: number) => conn.client.readContract({ ...anchor, functionName: 'round', args: [programId, semester] })
  const history = (semester: number) => conn.client.readContract({ ...anchor, functionName: 'history', args: [programId, semester] })

  async function attestation(semester: number) {
    const [[s, countDiff], alignedRoot, r, [issuer, authority]] = await Promise.all([
      conn.client.readContract({ ...anchor, functionName: 'status', args: [programId, semester] }),
      conn.client.readContract({ ...anchor, functionName: 'alignedRoot', args: [programId, semester] }),
      round(semester),
      history(semester),
    ])
    const entries = (xs: typeof issuer) =>
      xs.map(e => ({ root: e.root, count: e.count, timestamp: Number(e.timestamp), reasonHash: e.reasonHash }))
    return {
      program,
      programId,
      semester,
      status: STATUS[s] ?? 'MENUNGGU',
      countDiff: Number(countDiff),
      alignedRoot,
      round: { ...r, openedAt: Number(r.openedAt) },
      history: { issuer: entries(issuer), authority: entries(authority) },
    }
  }

  /** Snapshot → tree → Feeder → commitRoot. The reveal data is stored before the commit is sent. */
  function report(semesterIn: unknown, reasonIn: unknown = '') {
    const semester = checkSemester(semesterIn)
    const reason = typeof reasonIn === 'string' ? reasonIn.trim() : ''
    return exclusive(async () => {
      const [grades, graduations] = await Promise.all([siakad.grades(program, semester), siakad.graduations(program, semester)])
      if (!grades.length) throw fail(404, 'Tidak ada nilai untuk semester ini di SIAKAD')
      const records = buildSnapshot(grades, graduations, nim => store.saltFor(program, semester, nim))
      const { root, count } = buildTree(records)
      if (store.reports(program, semester)[0]?.root === root) throw fail(409, 'Data tidak berubah sejak laporan terakhir')
      const [r, [issued]] = await Promise.all([round(semester), history(semester)])
      const revision = issued.length > 0 || r.issuerSeal !== ZERO
      if (revision && !reason) throw fail(400, 'Laporan ulang wajib disertai alasan revisi')

      const feederId = await feeder.sendGrades(program, semester, records)
      const salt = randomHex32() // fresh per seal, never the record salts
      const seal = sealOf(root, count, salt, account.address, programId, semester)
      const reasonHash = reasonHashOf(reason)
      const id = store.addReport({
        program,
        semester,
        root,
        count,
        reason,
        reason_hash: reasonHash,
        feeder_id: feederId,
        records: JSON.stringify(records),
        seal,
        seal_salt: salt,
      })
      try {
        const { hash } = await send(conn, account, { ...anchor, functionName: 'commitRoot', args: [programId, semester, seal, reasonHash] })
        store.setState(id, 'committed', { commit_tx: hash })
        // count: every leaf (what is sealed on-chain); recordCount: grades and yudisium decisions, what people read
        return { id, feederId, semester, root, count, recordCount: reportedRecordCount(records), revision, reasonHash, commitTx: hash }
      } catch (e) {
        store.setState(id, 'failed', { error: revertName(e) ?? (e as Error).message })
        throw e
      }
    })
  }

  /** Reveal every stored seal whose round now also has PDDikti's seal. Safe to call repeatedly. */
  function revealPending() {
    return exclusive(async () => {
      const out: { id: number; semester: number; action: 'revealed' | 'waiting' | 'superseded' | 'already-revealed'; tx?: Hex }[] = []
      for (const row of store.pending(program)) {
        const r = await round(row.semester)
        const newer = store.reports(program, row.semester)[0]?.id !== row.id
        if (r.issuerSeal !== row.seal) {
          // replaced by a newer commit (or a commit that never landed): this seal can no longer be revealed
          if (row.state === 'committed' || newer) {
            store.setState(row.id, 'superseded')
            out.push({ id: row.id, semester: row.semester, action: 'superseded' })
          }
          continue
        }
        if (r.issuerRevealed) {
          store.setState(row.id, 'revealed')
          out.push({ id: row.id, semester: row.semester, action: 'already-revealed' })
          continue
        }
        if (r.authoritySeal === ZERO) {
          out.push({ id: row.id, semester: row.semester, action: 'waiting' })
          continue
        }
        const { hash } = await send(conn, account, {
          ...anchor,
          functionName: 'reveal',
          args: [programId, row.semester, row.root, row.count, row.seal_salt],
        })
        store.setState(row.id, 'revealed', { reveal_tx: hash })
        out.push({ id: row.id, semester: row.semester, action: 'revealed', tx: hash })
      }
      return out
    })
  }

  /** Single-course proof against the agreed root, for the student (from the report whose root is alignedRoot). */
  async function proof(semesterIn: unknown, nim: string, course: string) {
    const semester = checkSemester(semesterIn)
    const aligned = await conn.client.readContract({ ...anchor, functionName: 'alignedRoot', args: [programId, semester] })
    const rep = store.reports(program, semester).find(x => x.root === aligned)
    if (!rep) throw fail(404, 'Belum ada laporan terverifikasi untuk semester ini')
    const records = JSON.parse(rep.records) as GradeRecord[]
    const record = records.find(x => x.nim === nim && isCourseRecord(x) && x.courseCode.toUpperCase() === course.toUpperCase())
    if (!record) throw fail(404, 'Nilai tidak ditemukan di laporan yang terverifikasi')
    const pkg = proofFor(buildTree(records).tree, record, programId, semester)
    return { ...pkg, leaf: leafHash(pkg.fields), root: rep.root }
  }

  // ---- diplomas ----

  const sbt = { address: dep.sbt, abi: diplomaSBTAbi } as const

  /** The agreed report of a semester: status SELARAS and the stored snapshot whose root is alignedRoot. */
  async function agreedReport(semester: number): Promise<AgreedReport> {
    const [[s], root] = await Promise.all([
      conn.client.readContract({ ...anchor, functionName: 'status', args: [programId, semester] }),
      conn.client.readContract({ ...anchor, functionName: 'alignedRoot', args: [programId, semester] }),
    ])
    if (STATUS[s] !== 'SELARAS')
      throw fail(409, `Laporan semester ${semester} belum terverifikasi (status: ${reportStatusLabel(STATUS[s] ?? String(s))})`)
    const rep = store.reports(program, semester).find(r => r.root === root)
    if (!rep) throw fail(409, `Arsip laporan terverifikasi semester ${semester} tidak ada di kampus ini`)
    return { semester, root, records: JSON.parse(rep.records) as GradeRecord[] }
  }

  const holderPackage = (d: Diploma) => {
    const tokenId = d.token_id as number
    const pkg: DiplomaPackage = {
      v: 2,
      tokenId,
      vc: JSON.parse(d.vc) as DiplomaVC,
      disclosures: JSON.parse(d.disclosures) as CourseDisclosure[],
      graduation: JSON.parse(d.graduation) as GraduationProof,
    }
    return {
      tokenId,
      nim: d.nim,
      holder: d.holder,
      semester: d.semester,
      mintTx: d.mint_tx,
      revoked: d.revoked_reason ? { reason: d.revoked_reason, tx: d.revoke_tx } : null,
      package: pkg,
    }
  }

  /** A row left in 'minting' (crash or lost receipt): adopt the token if the mint landed, otherwise mark it failed. */
  async function settleMinting(d: Diploma) {
    const used = await conn.client.readContract({ ...sbt, functionName: 'credentialUsed', args: [d.vc_hash] })
    if (used) {
      const subject = (JSON.parse(d.vc) as DiplomaVC).credentialSubject.elise.subject
      const tokenId = await conn.client.readContract({ ...sbt, functionName: 'activeBySubject', args: [programId, subject] })
      const c = tokenId > 0n ? await conn.client.readContract({ ...sbt, functionName: 'credential', args: [tokenId] }) : null
      if (c?.credentialHash === d.vc_hash) {
        store.setMinted(d.id, Number(tokenId), null)
        return store.diplomaByToken(program, Number(tokenId))
      }
    }
    store.setMintFailed(d.id, 'mint tidak pernah tercatat')
    return undefined
  }

  /**
   * Issue a diploma to `holder` (the student's wallet). The transcript comes only from agreed reports; the VC is
   * signed with this campus's key and its hash minted into DiplomaSBT together with the YUDISIUM record + proof.
   */
  function issueDiploma(nimIn: unknown, holderIn: unknown) {
    const nim = typeof nimIn === 'string' ? nimIn.trim() : ''
    if (!nim) throw fail(400, 'nim wajib')
    if (typeof holderIn !== 'string' || !isAddress(holderIn, { strict: false })) throw fail(400, 'holder harus alamat dompet mahasiswa')
    const holder = getAddress(holderIn)
    return exclusive(async () => {
      let existing = store.activeDiploma(program, nim)
      if (existing?.state === 'minting') existing = await settleMinting(existing)
      if (existing) throw fail(409, `Mahasiswa ini sudah punya ijazah aktif (#${existing.token_id})`)

      const student = await siakad.student(program, nim)
      if (!student.graduation) throw fail(409, 'Mahasiswa ini belum diyudisium di SIAKAD')
      const graduationSemester = student.graduation.semester
      const reports = await Promise.all(transcriptSemesters(student, graduationSemester).map(agreedReport))
      const transcript = buildTranscript({ student, graduationSemester, reports, programId, newSalt: randomHex32 })
      const unsigned = diplomaVc({
        id: `urn:uuid:${randomUUID()}`,
        issuer: account.address,
        campusName: config.campusName ?? program,
        programTitle: config.programTitle ?? program,
        programId,
        graduationSemester,
        holder,
        studentName: student.name,
        transcript,
        issuedAt: new Date(),
      })
      const hash = vcHash(unsigned)
      const vc = withProof(unsigned, account.address, await account.signMessage({ message: { raw: hash } }))
      const id = store.addDiploma({
        program,
        nim,
        holder,
        semester: graduationSemester,
        vc_hash: hash,
        vc: JSON.stringify(vc),
        disclosures: JSON.stringify(transcript.disclosures),
        graduation: JSON.stringify(transcript.graduation),
      })
      try {
        const { hash: tx, receipt } = await send(conn, account, {
          ...sbt,
          functionName: 'mint',
          args: [holder, hash, programId, graduationSemester, transcript.graduation.record, transcript.graduation.proof],
        })
        const [minted] = parseEventLogs({ abi: diplomaSBTAbi, eventName: 'DiplomaMinted', logs: receipt.logs })
        if (!minted) throw new Error(`mint ${tx} tanpa event DiplomaMinted`)
        store.setMinted(id, Number(minted.args.tokenId), tx)
      } catch (e) {
        store.setMintFailed(id, revertName(e) ?? (e as Error).message)
        throw e
      }
      return holderPackage(store.activeDiploma(program, nim) as Diploma)
    })
  }

  function diploma(tokenIdIn: unknown) {
    const tokenId = Number(tokenIdIn)
    const d = Number.isInteger(tokenId) && tokenId > 0 ? store.diplomaByToken(program, tokenId) : undefined
    if (!d) throw fail(404, 'Ijazah tidak ditemukan di kampus ini')
    return holderPackage(d)
  }

  /** Revoke on-chain with keccak256(reason); the token and its history stay. */
  function revokeDiploma(tokenIdIn: unknown, reasonIn: unknown) {
    const reason = typeof reasonIn === 'string' ? reasonIn.trim() : ''
    if (!reason) throw fail(400, 'Pencabutan wajib disertai alasan')
    const d = diploma(tokenIdIn)
    return exclusive(async () => {
      const row = store.diplomaByToken(program, d.tokenId) as Diploma
      if (row.revoked_reason) throw fail(409, 'Ijazah ini sudah dicabut')
      const reasonHash = reasonHashOf(reason)
      const { hash } = await send(conn, account, { ...sbt, functionName: 'revoke', args: [BigInt(d.tokenId), reasonHash] })
      store.setRevoked(row.id, reason, hash)
      return { tokenId: d.tokenId, reasonHash, tx: hash }
    })
  }

  const photos = config.filesKey ? createPhotos({ program, filesKey: config.filesKey, dataDir: config.dataDir }) : null

  const cards = createCards({
    photos,
    program,
    programId,
    campusName: config.campusName ?? program,
    account,
    conn,
    dep,
    store,
    siakad,
    exclusive,
    agreedReport,
  })

  const objections = createObjections({
    program,
    programId,
    account,
    conn,
    dep,
    dataDir: config.dataDir,
    siakad,
    saltFor: (semester, nim) => store.saltFor(program, semester, nim),
    exclusive,
  })

  const publicReport = ({ records, seal_salt: _s, ...rest }: Report) => ({
    ...rest,
    recordCount: reportedRecordCount(JSON.parse(records || '[]') as GradeRecord[]),
  })

  /** Issued diplomas without the holder package (no disclosure salts). */
  const diplomas = (nim?: string) =>
    store.issuedDiplomas(program, nim).map(d => ({
      tokenId: d.token_id as number,
      nim: d.nim,
      name: (JSON.parse(d.vc) as DiplomaVC).credentialSubject.name,
      holder: d.holder,
      semester: d.semester,
      mintTx: d.mint_tx,
      revoked: d.revoked_reason ? { reason: d.revoked_reason, tx: d.revoke_tx } : null,
      createdAt: d.created_at,
    }))

  /** SIAKAD grades and yudisium decisions of one semester, as the campus staff see them. */
  async function siakadSemester(semesterIn: unknown) {
    const semester = checkSemester(semesterIn)
    const [grades, graduations] = await Promise.all([siakad.grades(program, semester), siakad.graduations(program, semester)])
    return { program, semester, grades, graduations }
  }

  /** Records a yudisium decision in SIAKAD for this program; it enters the next report of that semester. */
  function graduate(nimIn: unknown, semesterIn: unknown, gpaIn: unknown) {
    const nim = typeof nimIn === 'string' ? nimIn.trim() : ''
    if (!nim) throw fail(400, 'nim wajib')
    const semester = checkSemester(semesterIn)
    if (gpaIn !== undefined && gpaIn !== null && gpaIn !== '' && typeof gpaIn !== 'string' && typeof gpaIn !== 'number')
      throw fail(400, 'IPK tidak valid')
    const gpa = gpaIn === undefined || gpaIn === null || gpaIn === '' ? undefined : (gpaIn as string | number)
    return siakad.graduate(program, { nim, semester, ...(gpa === undefined ? {} : { gpa }) })
  }

  /** Grade records changed between report `id` and the report before it in the same semester. */
  function changedSincePrevious(semester: number, id: number) {
    const rows = store.reports(program, semester)
    const i = rows.findIndex(r => r.id === id)
    const now = rows[i]
    const before = rows[i + 1]
    return now && before ? changedGrades(JSON.parse(before.records) as GradeRecord[], JSON.parse(now.records) as GradeRecord[]) : 0
  }

  /**
   * Grades in SIAKAD now that differ from the latest report of `semester` (added, changed or removed; YUDISIUM
   * excluded): what a revision report would change. Staff use it to see a revision before sending it; the document
   * check compares revision evidence with it.
   */
  async function pendingChanges(semesterIn: unknown) {
    const semester = checkSemester(semesterIn)
    const last = store.reports(program, semester)[0]
    const grades = await siakad.grades(program, semester)
    if (!last) return { program, semester, reported: false, changes: [] }
    const before = new Map(
      (JSON.parse(last.records) as GradeRecord[])
        .filter(isCourseRecord)
        .map(r => [`${r.nim}|${r.courseCode}`, { letter: r.letterGrade, score: String(r.score) }]),
    )
    const now = new Map(grades.map(g => [`${g.nim}|${g.courseCode}`, g]))
    const changes: {
      nim: string
      name: string | null
      courseCode: string
      courseName: string | null
      before: { letter: string; score: string } | null
      after: { letter: string; score: string } | null
    }[] = []
    for (const [k, g] of now) {
      const b = before.get(k)
      if (!b || b.letter !== g.letter || Number(b.score) !== Number(g.score))
        changes.push({
          nim: g.nim,
          name: g.name,
          courseCode: g.courseCode,
          courseName: g.courseName,
          before: b ?? null,
          after: { letter: g.letter, score: String(g.score) },
        })
    }
    for (const [k, b] of before)
      if (!now.has(k)) {
        const [nim = '', courseCode = ''] = k.split('|')
        changes.push({ nim, name: null, courseCode, courseName: null, before: b, after: null })
      }
    return { program, semester, reported: true, changes }
  }

  // ---- grade import (CSV) ----

  /** SIAKAD and report state for checking an import: students, catalogue, grades of the file's semesters, yudisium. */
  async function importContext(semesters: number[]): Promise<ImportContext> {
    const [students, courses, ...grades] = await Promise.all([
      siakad.students(program),
      siakad.courses(program),
      ...semesters.map(s => siakad.grades(program, s)),
    ])
    const graduated = students.filter(s => s.status === 'lulus')
    const records = await Promise.all(graduated.map(s => siakad.student(program, s.nim)))
    return {
      students: new Map(students.map(s => [s.nim, { name: s.name, status: s.status }])),
      courses: new Map(courses.map(c => [c.courseCode, { name: c.courseName, credits: c.credits }])),
      grades: new Map(
        grades.flatMap((gs, i) => gs.map(g => [`${semesters[i]}|${g.nim}|${g.courseCode}`, { letter: g.letter, score: g.score }] as const)),
      ),
      graduations: new Map(records.flatMap(r => (r.graduation ? [[r.nim, r.graduation.semester] as const] : []))),
      reported: new Set(semesters.filter(s => store.reports(program, s).length > 0)),
    }
  }

  /** Every row checked, nothing written. The digest identifies this exact file for the confirmation. */
  async function previewImport(csvIn: unknown) {
    if (typeof csvIn !== 'string' || !csvIn.trim()) throw fail(400, 'Isi berkas CSV wajib dikirim')
    // a form round trip turns line ends into CRLF: the digest is over the text with LF line ends
    const csv = csvIn.replace(/\r\n?/g, '\n')
    if (Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) throw fail(413, `Berkas lebih dari ${MAX_CSV_BYTES / 1024} KB`)
    const digest = csvDigest(csv)
    const parsed = parseGradeCsv(csv)
    if (parsed.fileErrors.length) return summarize(digest, parsed.fileErrors, [])
    const semesters = [...new Set(parsed.rows.flatMap(r => (r.semester === null ? [] : [r.semester])))].sort()
    if (semesters.length > MAX_SEMESTERS)
      return summarize(digest, [`Paling banyak ${MAX_SEMESTERS} semester per berkas (berkas ini ${semesters.length})`], [])
    return summarize(digest, [], checkRows(parsed.rows, await importContext(semesters)))
  }

  /** The previewed file again: checked again from scratch, then written to SIAKAD in one transaction if every row is valid. */
  function importGrades(csvIn: unknown, digestIn: unknown, by: string) {
    if (!siakad.importConfigured) throw fail(503, 'Impor nilai belum dikonfigurasi (SIAKAD_IMPORT_TOKEN)')
    return exclusive(async () => {
      const preview = await previewImport(csvIn)
      if (typeof digestIn !== 'string' || digestIn.toLowerCase() !== preview.digest)
        throw fail(409, 'Berkas berbeda dari yang diperiksa; periksa ulang sebelum menyimpan')
      if (!preview.ready) throw Object.assign(fail(400, 'Masih ada baris yang tidak valid; tidak ada yang disimpan'), { preview })
      let written: { inserted: number; updated: number; unchanged: number }
      try {
        written = await siakad.importGrades(program, toImportRows(preview.rows))
      } catch (e) {
        const rowErrors = (e as { rowErrors?: { index: number; error: string }[] }).rowErrors
        if (!rowErrors) throw e
        // SIAKAD changed between the check and the write: its reasons, on the file's lines
        const rows = preview.rows.map((r, i) => ({ ...r, errors: rowErrors.filter(x => x.index === i).map(x => `SIAKAD: ${x.error}`) }))
        throw Object.assign(fail(400, 'SIAKAD menolak impor; tidak ada yang disimpan'), { preview: summarize(preview.digest, [], rows) })
      }
      const semesters = [...new Set(preview.rows.map(r => r.semester as number))].sort()
      imports.add({
        program,
        digest: preview.digest,
        rows: preview.rows.length,
        ...written,
        semesters: semesters.join(','),
        revision_semesters: preview.revisionSemesters.join(','),
        imported_by: by,
      })
      return { ...written, digest: preview.digest, semesters, revisionSemesters: preview.revisionSemesters }
    })
  }

  const importHistory = () =>
    imports.list(program).map(r => ({
      id: r.id,
      digest: r.digest,
      rows: r.rows,
      inserted: r.inserted,
      updated: r.updated,
      unchanged: r.unchanged,
      semesters: r.semesters ? r.semesters.split(',').map(Number) : [],
      revisionSemesters: r.revision_semesters ? r.revision_semesters.split(',').map(Number) : [],
      importedBy: r.imported_by,
      createdAt: r.created_at,
    }))

  return {
    program,
    programId,
    address: account.address,
    report,
    previewImport,
    importGrades,
    importHistory,
    /** Whether this instance's key is the program's key on-chain now (a program onboarded by the council is checked at start). */
    issuerCheck: async () => {
      const issuer = await conn.client.readContract({ ...anchor, functionName: 'programIssuer', args: [programId] })
      return { issuer, matches: issuer.toLowerCase() === account.address.toLowerCase() }
    },
    pendingChanges,
    changedSincePrevious,
    documentNotary: () => chainNotary({ conn, account, registry: dep.documents, programId }),
    revealPending,
    attestation,
    proof,
    issueDiploma,
    diploma,
    revokeDiploma,
    diplomas,
    cards,
    photos,
    objections,
    siakadSemester,
    graduate,
    student: (nim: string) => siakad.student(program, nim),
    enrolment: (nim: string) => enrolmentProof({ program, programId, siakad, agreedReport }, nim),
    reports: (semester: number) => store.reports(program, semester, true).map(publicReport),
    close: () => {
      objections.close()
      photos?.close()
      imports.close()
      store.close()
    },
  }
}

export type Campus = ReturnType<typeof createCampus>

export function createApp(config: Config & PaymentsOptions) {
  const auth = serviceAuth(config.auth, config.programCode) // a missing or short secret stops here, before any store opens
  const campus = createCampus(config)
  const may = guards(campus.program)
  const payments = createPayments(config)
  const fees = createFees(config)
  const documents = config.filesKey
    ? createDocuments({ program: campus.program, filesKey: config.filesKey, dataDir: config.dataDir, notary: campus.documentNotary() })
    : null
  const app = new Hono()
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    const status = ((e as { status?: number }).status ?? 500) as ContentfulStatusCode
    return c.json({ error: e.message, revert: revertName(e) ?? null }, status)
  })
  mountBankCallback(app, payments)
  app.use('*', auth)
  const anchoring = config.anchoring
  if (anchoring) {
    assertSecret(anchoring.secret, 'ANCHOR_REQUEST_SECRET')
    app.use('*', async (c, next) => {
      await next()
      if (c.req.method === 'POST' && c.res.status < 300 && ANCHORED_WRITES.test(c.req.path)) void requestAnchor(anchoring, campus.program)
    })
  }
  app.get('/health', c => c.json({ ok: true, program: campus.program, address: campus.address }))
  app.post('/reports', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { semester?: unknown; reason?: unknown; evidence?: unknown }
    // evidence (a recorded BUKTI_REVISI document for this semester) is checked before anything is sent
    const evidence = b.evidence ? needDocuments(documents).evidenceFor(b.evidence, checkSemester(b.semester)) : null
    const r = await campus.report(b.semester, b.reason ?? '')
    if (r.revision && documents)
      documents.noteRevision({ semester: r.semester, reportId: r.id, changed: campus.changedSincePrevious(r.semester, r.id), evidence })
    return c.json({ ...r, evidence }, 201)
  })
  app.get('/reports/changes', async c => {
    may.staff(c)
    return c.json(await campus.pendingChanges(Number(c.req.query('semester'))))
  })
  app.get('/reports', c => {
    may.staffOrGovernment(c)
    return c.json(campus.reports(checkSemester(Number(c.req.query('semester')))))
  })
  app.get('/status/:semester', async c => {
    may.staffOrGovernment(c)
    return c.json(await campus.attestation(checkSemester(Number(c.req.param('semester')))))
  })
  app.post('/reveal', async c => {
    may.admin(c)
    return c.json(await campus.revealPending())
  })
  app.get('/siakad/grades', async c => {
    may.staff(c)
    return c.json(await campus.siakadSemester(Number(c.req.query('semester'))))
  })
  const importLimit = bodyLimit({
    maxSize: MAX_CSV_BYTES * 2 + 4096,
    onError: c => c.json({ error: `Berkas lebih dari ${MAX_CSV_BYTES / 1024} KB` }, 413),
  })
  app.post('/grades/import/preview', importLimit, async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { csv?: unknown }
    return c.json(await campus.previewImport(b.csv))
  })
  app.post('/grades/import', importLimit, async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { csv?: unknown; digest?: unknown }
    const claims = c.get('claims' as never) as ServiceClaims
    try {
      return c.json(await campus.importGrades(b.csv, b.digest, claims.sub), 201)
    } catch (e) {
      const preview = (e as { preview?: unknown }).preview
      if (preview) return c.json({ error: (e as Error).message, preview }, 400)
      throw e
    }
  })
  app.get('/grades/imports', c => {
    may.staff(c)
    return c.json(campus.importHistory())
  })
  app.post('/graduations', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { nim?: unknown; semester?: unknown; gpa?: unknown; sk?: unknown }
    // the SK yudisium (a recorded SK_YUDISIUM document for this student and semester) is checked before SIAKAD is told
    const sk = b.sk ? needDocuments(documents).skFor(b.sk, checkSemester(b.semester), typeof b.nim === 'string' ? b.nim.trim() : '') : null
    return c.json({ ...(await campus.graduate(b.nim, b.semester, b.gpa)), sk }, 201)
  })
  app.get('/students/:nim', async c => {
    const nim = c.req.param('nim')
    may.staffOrStudent(c, nim)
    return c.json(await campus.student(nim))
  })
  app.get('/diplomas', c => {
    const scope = may.listScope(c)
    return c.json(campus.diplomas(scope === 'all' ? undefined : scope.nim))
  })
  app.post('/diplomas', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { nim?: unknown; holder?: unknown }
    return c.json(await campus.issueDiploma(b.nim, b.holder), 201)
  })
  app.get('/diplomas/:tokenId', c => {
    const d = campus.diploma(c.req.param('tokenId'))
    may.staffOrStudent(c, d.nim)
    return c.json(d)
  })
  app.post('/diplomas/:tokenId/revoke', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { reason?: unknown }
    return c.json(await campus.revokeDiploma(c.req.param('tokenId'), b.reason))
  })
  app.get('/proof', async c => {
    const nim = c.req.query('nim') ?? ''
    may.staffOrStudent(c, nim)
    return c.json(await campus.proof(Number(c.req.query('semester')), nim, c.req.query('course') ?? ''))
  })

  app.get('/enrolment/:nim', async c => {
    may.admin(c)
    return c.json(await campus.enrolment(c.req.param('nim')))
  })

  mountCards(app, campus.cards, may)
  mountObjections(app, campus.objections, may, campus.program)
  mountPayments(app, payments, may)
  mountFees(app, fees, may)
  mountDocuments(app, documents, may, campus.program)
  mountPhotos(app, campus.photos, may, campus.program)

  let timer: ReturnType<typeof setInterval> | undefined
  /** Calls revealPending every `ms` (0 = off). Errors are logged, the loop keeps going. */
  const poll = (ms: number) => {
    if (timer) clearInterval(timer)
    timer =
      ms > 0
        ? setInterval(() => campus.revealPending().catch(e => console.error('revealPending:', revertName(e) ?? e.message)), ms)
        : undefined
  }
  return {
    app,
    campus,
    payments,
    poll,
    close: () => {
      poll(0)
      campus.close()
      fees.close()
      documents?.close()
      return payments.close()
    },
  }
}

const needDocuments = <T>(d: T | null) => {
  if (!d) throw fail(503, 'Penyimpanan dokumen belum dikonfigurasi (FILES_KEY)')
  return d
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

/** FILES_KEY is required to start: documents are never stored unencrypted. */
function filesKeyOf(env: NodeJS.ProcessEnv) {
  const v = env.FILES_KEY
  if (!v?.trim()) throw new Error('FILES_KEY belum di-set (minimal 32 byte, untuk enkripsi dokumen)')
  filesKeyFrom(v)
  return v
}

export function configFromEnv(env = process.env): Config & PaymentsOptions & { port: number; host: string; pollMs: number } {
  return {
    ...paymentsFromEnv(env),
    auth: { secret: secretFromEnv(env, 'campus-adapter') },
    filesKey: filesKeyOf(env),
    siakadImportToken: env.SIAKAD_IMPORT_TOKEN?.trim() || undefined,
    onboarded: env.PROGRAM_ONBOARDED === '1',
    campusKey: need(env, 'CAMPUS_KEY') as Hex,
    programCode: need(env, 'PROGRAM_CODE'),
    siakadUrl: need(env, 'SIAKAD_URL'),
    feederUrl: need(env, 'FEEDER_URL'),
    feederUsername: env.FEEDER_USERNAME?.trim() || undefined,
    feederPassword: need(env, 'FEEDER_PASSWORD'),
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    campusName: env.CAMPUS_NAME?.trim() || undefined,
    programTitle: env.PROGRAM_TITLE?.trim() || undefined,
    port: Number(env.PORT ?? 4110),
    host: env.HOST ?? '127.0.0.1',
    pollMs: Number(env.POLL_MS ?? 5000),
    ...(env.ANCHORING_URL?.trim() ? { anchoring: { url: env.ANCHORING_URL.trim(), secret: need(env, 'ANCHOR_REQUEST_SECRET') } } : {}),
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app, poll, campus } = createApp(config)
  poll(config.pollMs)
  campus
    .issuerCheck()
    .then(r => {
      if (!r.matches)
        console.warn(
          `campus-adapter ${config.programCode}: kunci ${campus.address} bukan kunci prodi di chain (${r.issuer}); usulan "Daftarkan prodi baru" atau "Ganti kunci kampus" belum dijalankan?`,
        )
    })
    .catch(e => console.warn(`campus-adapter ${config.programCode}: kunci prodi di chain tidak terbaca (${(e as Error).message})`))
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`campus-adapter ${config.programCode} di http://${i.address}:${i.port}`),
  )
}
