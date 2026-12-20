// Digital student ID cards (KTM): built from SIAKAD's profile of the student and the wallet the student registered,
// signed with this campus's key, and recorded in StudentCardRegistry with one of the student's records from an agreed
// report as proof that the student is enrolled. Only the card hash, holder, validity and revocation go on-chain; the
// field salts and the photo stay in the campus database and with the student.
import { createHash } from 'node:crypto'
import {
  CARD_STATE,
  type CardState,
  type Connection,
  type ConsortiumDeployment,
  revertName,
  send,
  studentCardRegistryAbi,
} from '@elise/chain'
import {
  CARD_FIELDS,
  type CardDisclosure,
  type CardField,
  type CardHolderPackage,
  type CardStatus,
  cardClaims,
  cardHash,
  type ReportRecord,
  type StudentCardClaims,
  toReportRecord,
} from '@elise/credentials'
import { buildTree, CONTEXT_COURSE, proofFor, type RecordContext } from '@elise/hashing'
import type { Hono } from 'hono'
import { getAddress, type Hex, isAddress, keccak256, parseEventLogs, toHex } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import type { guards } from './auth.ts'
import type { siakadClient } from './clients.ts'
import type { AgreedReport } from './diploma.ts'
import { fail } from './errors.ts'
import { PHOTO_REF, type Photos } from './photos.ts'
import type { SiakadStudent } from './snapshot.ts'
import { type CardRow, randomHex16, type Store } from './store.ts'

const WIB = 7 * 3600

/**
 * Last second (WIB) of the academic semester that `unix` falls in: ganjil runs August–January and ends 31 January,
 * genap runs February–July and ends 31 July.
 */
export function semesterEnd(unix: number): number {
  const d = new Date((unix + WIB) * 1000)
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() // 0 = January
  const [year, month] = m >= 7 ? [y + 1, 0] : m === 0 ? [y, 0] : [y, 6]
  return Date.UTC(year, month, 31, 23, 59, 59) / 1000 - WIB
}

/** The validity a new card or a renewal gets: the end of the semester after `from`, but never past the bound. */
export const validityFrom = (from: number, bound: number) => Math.min(semesterEnd(from), bound)

/** Values for every card field from SIAKAD. `foto` is the photo file's SHA-256, never the photo. */
export function cardValues(student: Pick<SiakadStudent, 'nim' | 'name' | 'profile'>, photoSha256: Hex): Record<CardField, string> {
  const p = student.profile
  return {
    nama: student.name,
    nim: student.nim,
    email: p.email,
    prodi: p.prodi,
    fakultas: p.fakultas,
    jenjang: p.jenjang,
    angkatan: p.angkatan,
    foto: photoSha256,
  }
}

export const sha256Of = (bytes: Uint8Array) => `0x${createHash('sha256').update(bytes).digest('hex')}` as Hex

/** Statuses a card can carry; lulus and keluar students get none. */
export const cardStatusOf = (s: SiakadStudent['profile']['status']): CardStatus | null => (s === 'aktif' || s === 'cuti' ? s : null)

export type Enrolment = { semester: number; record: ReportRecord; proof: Hex[] }

/**
 * The student's newest semester (not older than `minSemester`) whose agreed report holds their reserved record of
 * `context`, with that record and its proof: what StudentCardRegistry ('card') or EducationFund ('fund') checks. The
 * record's NIM hash is salted for that context only, so it never matches what a diploma or grade proof discloses.
 */
export async function findEnrolment(
  student: Pick<SiakadStudent, 'nim' | 'grades'>,
  programId: Hex,
  agreedReport: (semester: number) => Promise<AgreedReport>,
  minSemester = 0,
  context: RecordContext = 'card',
): Promise<Enrolment> {
  const semesters = [...new Set(student.grades.map(g => g.semester))].filter(s => s >= minSemester).sort((a, b) => b - a)
  for (const semester of semesters) {
    const report = await agreedReport(semester).catch(() => null)
    const record = report?.records.find(r => r.nim === student.nim && r.courseCode === CONTEXT_COURSE[context])
    if (!report || !record) continue
    return { semester, record: toReportRecord(record), proof: proofFor(buildTree(report.records).tree, record, programId, semester).proof }
  }
  throw fail(
    409,
    minSemester
      ? `Belum ada laporan terverifikasi semester ${minSemester} atau sesudahnya yang memuat mahasiswa ini`
      : 'Belum ada laporan terverifikasi yang memuat mahasiswa ini; laporkan semesternya dan tunggu pemeriksaan PDDikti',
  )
}

export type CardDeps = {
  program: string
  programId: Hex
  campusName: string
  account: PrivateKeyAccount
  conn: Connection
  dep: ConsortiumDeployment
  store: Store
  siakad: ReturnType<typeof siakadClient>
  /** the campus's single write queue */
  exclusive: <T>(job: () => Promise<T>) => Promise<T>
  agreedReport: (semester: number) => Promise<AgreedReport>
  /** student-uploaded pas foto approved by the campus; without it (or without an approved one) SIAKAD's pas foto is used */
  photos?: Photos | null
}

export type CardSummary = {
  cardId: number
  nim: string
  name: string
  holder: Hex
  status: CardStatus
  semester: number
  validUntil: number
  state: CardState
  revoked: { reason: string; tx: Hex | null } | null
  replacedBy: number | null
  issueTx: Hex | null
  createdAt: string
}

export function createCards(d: CardDeps) {
  if (!d.dep.cards) throw new Error('deployment tanpa StudentCardRegistry (cards)')
  const reg = { address: d.dep.cards, abi: studentCardRegistryAbi } as const
  const read = d.conn.client
  const onChain = async (cardId: number) => {
    const [c, s] = await Promise.all([
      read.readContract({ ...reg, functionName: 'card', args: [BigInt(cardId)] }),
      read.readContract({ ...reg, functionName: 'state', args: [BigInt(cardId)] }),
    ])
    return { card: c, state: CARD_STATE[s] ?? 'TIDAK_ADA' }
  }
  const chainNow = async () => Number((await read.getBlock()).timestamp)
  /** Latest validity StudentCardRegistry accepts for a card backed by `semester`. */
  const bound = async (semester: number) => {
    const [agreed, max] = await Promise.all([
      read.readContract({ ...reg, functionName: 'agreedAt', args: [d.programId, semester] }),
      read.readContract({ ...reg, functionName: 'maxValidity' }),
    ])
    return Number(agreed + max)
  }

  const summary = async (row: CardRow): Promise<CardSummary> => {
    const id = row.card_id as number
    const { card, state } = await onChain(id)
    const claims = JSON.parse(row.claims) as StudentCardClaims
    const name = (JSON.parse(row.disclosures) as CardDisclosure[]).find(x => x.field === 'nama')?.value ?? row.nim
    return {
      cardId: id,
      nim: row.nim,
      name,
      holder: row.holder,
      status: claims.status,
      semester: Number(card.semesterId),
      validUntil: Number(card.validUntil),
      state,
      revoked: row.revoked_reason ? { reason: row.revoked_reason, tx: row.revoke_tx } : null,
      replacedBy: card.replacedBy > 0n ? Number(card.replacedBy) : null,
      issueTx: row.issue_tx,
      createdAt: row.created_at,
    }
  }

  /** What the student keeps: the card id, signed claims, every field with its salt, and the photo file. */
  const holderPackage = async (row: CardRow) => {
    const pkg: CardHolderPackage = {
      cardId: row.card_id as number,
      claims: JSON.parse(row.claims) as StudentCardClaims,
      signature: row.signature,
      disclosures: JSON.parse(row.disclosures) as CardDisclosure[],
    }
    const photo = row.photo.startsWith(PHOTO_REF) ? (d.photos?.dataUrl(row.photo) ?? '') : row.photo
    return { ...(await summary(row)), photo, package: pkg }
  }

  /** A row left in 'issuing' (crash or lost receipt): adopt the card if the transaction landed, else mark it failed. */
  async function settleIssuing(row: CardRow) {
    const id = Number(await read.readContract({ ...reg, functionName: 'cardOf', args: [row.card_hash] }))
    if (id > 0) {
      d.store.setCardIssued(row.id, id, null)
      return d.store.cardById(d.program, id)
    }
    d.store.setCardFailed(row.id, 'penerbitan tidak pernah tercatat')
    return undefined
  }

  /** The photo a new card carries: the campus-approved upload if there is one, otherwise SIAKAD's pas foto. */
  async function cardPhoto(nim: string) {
    const approved = d.photos?.approvedFor(nim)
    if (approved) return { sha256: approved.sha256, stored: `${PHOTO_REF}${approved.id}` }
    const p = await d.siakad.photo(d.program, nim)
    return { sha256: sha256Of(p.bytes), stored: `data:${p.type};base64,${Buffer.from(p.bytes).toString('base64')}` }
  }

  /** Issue a KTM to `holder` (the wallet the student registered with the portal). Supersedes the student's live card. */
  function issue(nimIn: unknown, holderIn: unknown) {
    const nim = typeof nimIn === 'string' ? nimIn.trim() : ''
    if (!nim) throw fail(400, 'nim wajib')
    if (typeof holderIn !== 'string' || !isAddress(holderIn, { strict: false })) throw fail(400, 'holder harus alamat dompet mahasiswa')
    const holder = getAddress(holderIn)
    return d.exclusive(() => issueNow(nim, holder))
  }

  /** The issue itself; runs inside the write queue (issue, or a renewal that needs a new photo). */
  async function issueNow(nim: string, holder: Hex) {
    {
      let live = d.store.liveCard(d.program, nim)
      if (live?.state === 'issuing') live = await settleIssuing(live)
      const student = await d.siakad.student(d.program, nim)
      const status = cardStatusOf(student.profile.status)
      if (!status) throw fail(409, `Status mahasiswa di SIAKAD ${student.profile.status}: KTM hanya untuk mahasiswa aktif atau cuti`)
      const photo = await cardPhoto(nim)
      const enrolment = await findEnrolment(student, d.programId, d.agreedReport)
      const validUntil = validityFrom(await chainNow(), await bound(enrolment.semester))

      const values = cardValues(student, photo.sha256)
      const disclosures: CardDisclosure[] = CARD_FIELDS.map(field => ({ field, salt: randomHex16(), value: values[field] }))
      const claims = cardClaims({
        programId: d.programId,
        issuer: d.account.address,
        issuerName: d.campusName,
        holder,
        status,
        disclosures,
      })
      const hash = cardHash(claims)
      const signature = await d.account.signMessage({ message: { raw: hash } })
      let replaces = 0n
      if (live?.card_id) {
        const s = (await onChain(live.card_id)).state
        if (s === 'AKTIF' || s === 'KEDALUWARSA') replaces = BigInt(live.card_id)
      }
      const id = d.store.addCard({
        program: d.program,
        nim,
        holder,
        card_hash: hash,
        claims: JSON.stringify(claims),
        signature,
        disclosures: JSON.stringify(disclosures),
        photo: photo.stored,
        semester: enrolment.semester,
        valid_until: validUntil,
      })
      try {
        const { hash: tx, receipt } = await send(d.conn, d.account, {
          ...reg,
          functionName: 'issue',
          args: [d.programId, hash, holder, BigInt(validUntil), enrolment.semester, enrolment.record, enrolment.proof, replaces],
        })
        const [issued] = parseEventLogs({ abi: studentCardRegistryAbi, eventName: 'CardIssued', logs: receipt.logs })
        if (!issued) throw new Error(`issue ${tx} tanpa event CardIssued`)
        d.store.setCardIssued(id, Number(issued.args.id), tx)
        for (const r of parseEventLogs({ abi: studentCardRegistryAbi, eventName: 'CardReplaced', logs: receipt.logs }))
          d.store.setCardReplaced(d.program, Number(r.args.id), Number(r.args.by))
        return holderPackage(d.store.cardById(d.program, Number(issued.args.id)) as CardRow)
      } catch (e) {
        d.store.setCardFailed(id, revertName(e) ?? (e as Error).message)
        throw e
      }
    }
  }

  const row = (cardIdIn: unknown) => {
    const cardId = Number(cardIdIn)
    const r = Number.isInteger(cardId) && cardId > 0 ? d.store.cardById(d.program, cardId) : undefined
    if (!r) throw fail(404, 'KTM tidak ditemukan di kampus ini')
    return r
  }

  /**
   * Extend a live card to the end of the next semester, backed by an agreed report no older than the card's current
   * basis. The student's SIAKAD status must still be the one on the card; otherwise the campus issues a new card.
   */
  function renew(cardIdIn: unknown) {
    const r = row(cardIdIn)
    return d.exclusive(async () => {
      const cardId = r.card_id as number
      const { card, state } = await onChain(cardId)
      if (state === 'DICABUT' || state === 'DIGANTIKAN') throw fail(409, `KTM #${cardId} sudah ${state.toLowerCase()}`)
      // a photo approved since this card was issued can't be added to it (the digest is signed): a new card replaces it
      const approved = d.photos?.approvedFor(r.nim)
      const onCard = (JSON.parse(r.disclosures) as CardDisclosure[]).find(x => x.field === 'foto')?.value
      if (approved && approved.sha256.toLowerCase() !== onCard?.toLowerCase()) {
        const next = await issueNow(r.nim, r.holder)
        return {
          cardId: next.cardId,
          semester: next.semester,
          validUntil: next.validUntil,
          tx: next.issueTx,
          reissued: true,
          replaces: cardId,
        }
      }
      const student = await d.siakad.student(d.program, r.nim)
      const claims = JSON.parse(r.claims) as StudentCardClaims
      const status = cardStatusOf(student.profile.status)
      if (!status) throw fail(409, `Status mahasiswa di SIAKAD ${student.profile.status}: KTM tidak bisa diperpanjang`)
      if (status !== claims.status)
        throw fail(409, `Status di SIAKAD sekarang ${status}, di kartu ${claims.status}: terbitkan KTM baru, bukan perpanjangan`)
      const enrolment = await findEnrolment(student, d.programId, d.agreedReport, Number(card.semesterId))
      const from = Math.max(await chainNow(), Number(card.validUntil)) + 1
      const validUntil = validityFrom(from, await bound(enrolment.semester))
      if (validUntil <= Number(card.validUntil))
        throw fail(
          409,
          'Belum bisa diperpanjang: masa berlaku sudah sampai batas laporan yang disepakati. Laporkan semester berikutnya dan tunggu pemeriksaan PDDikti.',
        )
      const { hash } = await send(d.conn, d.account, {
        ...reg,
        functionName: 'renew',
        args: [BigInt(cardId), BigInt(validUntil), enrolment.semester, enrolment.record, enrolment.proof],
      })
      d.store.setCardRenewed(d.program, cardId, enrolment.semester, validUntil, hash)
      return { cardId, semester: enrolment.semester, validUntil, tx: hash, reissued: false, replaces: null }
    })
  }

  /** Revoke on-chain with keccak256(reason); the card and its history stay. */
  function revoke(cardIdIn: unknown, reasonIn: unknown) {
    const reason = typeof reasonIn === 'string' ? reasonIn.trim() : ''
    if (!reason) throw fail(400, 'Pencabutan wajib disertai alasan')
    const r = row(cardIdIn)
    return d.exclusive(async () => {
      const cardId = r.card_id as number
      if ((await onChain(cardId)).state === 'DICABUT') throw fail(409, 'KTM ini sudah dicabut')
      const reasonHash = keccak256(toHex(reason))
      const { hash } = await send(d.conn, d.account, { ...reg, functionName: 'revoke', args: [BigInt(cardId), reasonHash] })
      d.store.setCardRevoked(d.program, cardId, reason, hash)
      return { cardId, reasonHash, tx: hash }
    })
  }

  return {
    issue,
    renew,
    revoke,
    /** Issued cards, newest first, with their on-chain state (no salts, no photo). */
    list: (nim?: string) => Promise.all(d.store.issuedCards(d.program, nim).map(summary)),
    /** One card with the holder package; the caller checks who may see it. */
    card: (cardIdIn: unknown) => holderPackage(row(cardIdIn)),
    nimOf: (cardIdIn: unknown) => row(cardIdIn).nim,
    /** SIAKAD's students of this program with their profile, for the campus's card desk. */
    students: () => d.siakad.students(d.program),
  }
}

export type Cards = ReturnType<typeof createCards>

export function mountCards(app: Hono, cards: Cards, may: ReturnType<typeof guards>) {
  app.get('/cards', async c => {
    const scope = may.listScope(c)
    return c.json(await cards.list(scope === 'all' ? undefined : scope.nim))
  })
  app.post('/cards', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { nim?: unknown; holder?: unknown }
    return c.json(await cards.issue(b.nim, b.holder), 201)
  })
  app.get('/cards/:cardId', async c => {
    may.staffOrStudent(c, cards.nimOf(c.req.param('cardId')))
    return c.json(await cards.card(c.req.param('cardId')))
  })
  app.post('/cards/:cardId/renew', async c => {
    may.admin(c)
    return c.json(await cards.renew(c.req.param('cardId')))
  })
  app.post('/cards/:cardId/revoke', async c => {
    may.admin(c)
    const b = (await c.req.json().catch(() => ({}))) as { reason?: unknown }
    return c.json(await cards.revoke(c.req.param('cardId'), b.reason))
  })
  app.get('/siakad/students', async c => {
    may.staff(c)
    return c.json(await cards.students())
  })
}
