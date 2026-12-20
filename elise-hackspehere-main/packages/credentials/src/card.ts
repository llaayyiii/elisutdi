// Digital student ID card (KTM). The campus signs a small credential: the always-visible part (program, issuer key and
// name, holder wallet, academic status) and one salted digest per personal field. keccak256 of its canonical JSON is
// the `cardHash` StudentCardRegistry stores; the signature is EIP-191 over that hash with the campus key, as for the
// diploma VC. The holder keeps the salts and reveals the fields they choose; a shared link carries only those, plus
// the digests of the rest. Validity, revocation and replacement live on-chain only, so a renewal never needs a new
// card or a reprint.
//
// The link leaves out what the chain already knows (program, issuer key, holder): the verifier reads them from the
// card's on-chain record, rebuilds the credential and compares hashes. That keeps the package small enough for a QR
// code printed on an ID-1 card.
import {
  bytesToHex,
  encodeAbiParameters,
  getAddress,
  type Hex,
  hexToBytes,
  keccak256,
  parseAbiParameters,
  recoverMessageAddress,
  toHex,
} from 'viem'
import { asObject, decodeJson, encodeJson, fromBase64Url, isIntIn, toBase64Url } from './base64url.ts'
import { didOf, sameAddress } from './did.ts'
import { CARD_STATE, type Locale, REPORT_STATUS } from './labels.ts'
import { type ProofTrail, type ProvenAt, proofTrail, sealedCheck } from './proof.ts'
import { canonicalJson } from './vc.ts'

/** Selectively disclosable fields, in digest order. Never date of birth, NIK or address. */
export const CARD_FIELDS = ['nama', 'nim', 'email', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto'] as const
export type CardField = (typeof CARD_FIELDS)[number]

export const CARD_FIELD_LABEL: Record<CardField, string> = {
  nama: 'Nama',
  nim: 'NIM',
  email: 'Email kampus',
  prodi: 'Program studi',
  fakultas: 'Fakultas',
  jenjang: 'Jenjang',
  angkatan: 'Angkatan',
  foto: 'Foto',
}

export const CARD_FIELD_LABEL_EN: Record<CardField, string> = {
  nama: 'Name',
  nim: 'Student number (NIM)',
  email: 'Campus email',
  prodi: 'Study programme',
  fakultas: 'Faculty',
  jenjang: 'Degree level',
  angkatan: 'Intake year',
  foto: 'Photo',
}

/** A card field's label in a locale ("Study programme" / "Program studi"). */
export const cardFieldLabel = (field: CardField, locale: Locale): string =>
  (locale === 'en' ? CARD_FIELD_LABEL_EN : CARD_FIELD_LABEL)[field]

/** What a holder reveals unless they choose otherwise: enough to recognise the student, without NIM or e-mail. */
export const DEFAULT_REVEALED: readonly CardField[] = ['nama', 'prodi', 'fakultas', 'jenjang', 'angkatan', 'foto']

export const CARD_STATUSES = ['aktif', 'cuti'] as const
export type CardStatus = (typeof CARD_STATUSES)[number]

/** The signed card credential. cardHash(claims) is what StudentCardRegistry records. */
export type StudentCardClaims = {
  type: 'ELISE-KTM'
  v: 1
  programId: Hex
  /** checksummed address of the campus key that signs and issues */
  issuer: Hex
  /** kampus penerbit, always visible */
  issuerName: string
  /** checksummed address of the student's wallet */
  holder: Hex
  status: CardStatus
  /** fieldDigest of every CARD_FIELDS entry, in that order */
  digests: Hex[]
}

/** One field with its 16-byte salt. `foto` holds the SHA-256 (0x…) of the photo file, never the photo. */
export type CardDisclosure = { field: CardField; salt: Hex; value: string }

/** Everything the holder keeps: the card id, the signed claims, and every field with its salt. */
export type CardHolderPackage = { cardId: number; claims: StudentCardClaims; signature: Hex; disclosures: CardDisclosure[] }

/** A hidden field in a shared package: only its digest. */
export type HiddenField = { field: CardField; digest: Hex }
export type CardEntry = CardDisclosure | HiddenField

/** What a link or QR carries: one entry per CARD_FIELDS, revealed (salt + value) or hidden (digest). */
export type CardPackage = {
  t: 'ktm'
  v: 1
  cardId: number
  issuerName: string
  status: CardStatus
  signature: Hex
  entries: CardEntry[]
}

const digestParams = parseAbiParameters('bytes16 salt, string field, string value')

/** Binds the value to its field name, so values can't be moved between fields. */
export const fieldDigest = (d: CardDisclosure): Hex => keccak256(encodeAbiParameters(digestParams, [d.salt, d.field, d.value]))

export const cardHash = (claims: StudentCardClaims): Hex => keccak256(toHex(canonicalJson(claims)))

export const isRevealed = (e: CardEntry): e is CardDisclosure => 'value' in e

/** The claims for a set of disclosures (one per field, any order). */
export function cardClaims(opts: {
  programId: Hex
  issuer: string
  issuerName: string
  holder: string
  status: CardStatus
  disclosures: CardDisclosure[]
}): StudentCardClaims {
  return {
    type: 'ELISE-KTM',
    v: 1,
    programId: opts.programId,
    issuer: getAddress(opts.issuer),
    issuerName: opts.issuerName,
    holder: getAddress(opts.holder),
    status: opts.status,
    digests: CARD_FIELDS.map(f => {
      const d = opts.disclosures.find(x => x.field === f)
      if (!d) throw new Error(`field ${f} tidak ada`)
      return fieldDigest(d)
    }),
  }
}

/** Address that signed cardHash(claims) (EIP-191 over the raw 32 bytes). */
export const recoverCardSigner = (claims: StudentCardClaims, signature: Hex) =>
  recoverMessageAddress({ message: { raw: cardHash(claims) }, signature })

/** The shared package revealing only `reveal`; every other field travels as its digest. */
export function shareCard(holder: CardHolderPackage, reveal: readonly CardField[]): CardPackage {
  return {
    t: 'ktm',
    v: 1,
    cardId: holder.cardId,
    issuerName: holder.claims.issuerName,
    status: holder.claims.status,
    signature: holder.signature,
    entries: CARD_FIELDS.map(field => {
      const d = holder.disclosures.find(x => x.field === field)
      if (!d) throw new Error(`field ${field} tidak ada di paket kartu`)
      return reveal.includes(field) ? d : { field, digest: fieldDigest(d) }
    }),
  }
}

/** Rebuilds the claims from a shared package and the card's on-chain record (program, issuer, holder). */
export function claimsOf(pkg: CardPackage, onChain: { programId: Hex; issuer: Hex; holder: Hex }): StudentCardClaims {
  return {
    type: 'ELISE-KTM',
    v: 1,
    programId: onChain.programId,
    issuer: getAddress(onChain.issuer),
    issuerName: pkg.issuerName,
    holder: getAddress(onChain.holder),
    status: pkg.status,
    digests: pkg.entries.map(e => (isRevealed(e) ? fieldDigest(e) : e.digest)),
  }
}

// ---- wire format: {t, v, id, n, s, g, f} as base64url JSON; bytes as base64url, not hex, to keep the QR small ----

const b64 = (h: Hex) => toBase64Url(hexToBytes(h))
const unb64 = (s: unknown, bytes: number): Hex => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('bukan base64url')
  const b = fromBase64Url(s)
  if (b.length !== bytes) throw new Error(`panjang ${b.length}, seharusnya ${bytes} byte`)
  return bytesToHex(b)
}

export const encodeCardPackage = (p: CardPackage) =>
  encodeJson({
    t: 'ktm',
    v: 1,
    id: p.cardId,
    n: p.issuerName,
    s: p.status,
    g: b64(p.signature),
    f: p.entries.map(e => (isRevealed(e) ? [b64(e.salt), e.value] : b64(e.digest))),
  })

/** Accepts the bare fragment or a full link. Throws on anything that is not a complete KTM package. */
export function decodeCardPackage(input: string): CardPackage {
  let raw: unknown
  try {
    raw = decodeJson(input)
  } catch {
    throw new Error('Bukan paket KTM ELISE, atau terpotong saat disalin')
  }
  const p = asObject(raw)
  if (p.t !== 'ktm') throw new Error('Bukan paket KTM ELISE')
  if (p.v !== 1) throw new Error(`Versi paket KTM tidak dikenal: ${String(p.v)}`)
  try {
    if (!isIntIn(p.id, 1, Number.MAX_SAFE_INTEGER)) throw new Error('id')
    if (typeof p.n !== 'string' || p.n.length > 200) throw new Error('n')
    if (!CARD_STATUSES.includes(p.s as CardStatus)) throw new Error('s')
    if (!Array.isArray(p.f) || p.f.length !== CARD_FIELDS.length) throw new Error('f')
    const entries = p.f.map((e: unknown, i: number): CardEntry => {
      const field = CARD_FIELDS[i] as CardField
      if (typeof e === 'string') return { field, digest: unb64(e, 32) }
      if (!Array.isArray(e) || e.length !== 2 || typeof e[1] !== 'string' || e[1].length > 500) throw new Error(field)
      return { field, salt: unb64(e[0], 16), value: e[1] }
    })
    return { t: 'ktm', v: 1, cardId: p.id, issuerName: p.n, status: p.s as CardStatus, signature: unb64(p.g, 65), entries }
  } catch {
    throw new Error('Paket KTM tidak lengkap')
  }
}

// ---- verification ----

/** StudentCardRegistry.card(id), with numbers as numbers. */
export type OnChainCard = {
  programId: Hex
  cardHash: Hex
  subject: Hex
  reasonHash: Hex
  holder: Hex
  issuer: Hex
  semesterId: number
  issuedAt: number
  validUntil: number
  revokedAt: number
  replacedBy: number
}

/** StudentCardRegistry.State names (see CARD_STATE in @elise/chain). */
export type CardChainState = 'TIDAK_ADA' | 'AKTIF' | 'KEDALUWARSA' | 'DICABUT' | 'DIGANTIKAN'

export type CardChainReads = {
  /** null when no card has this id */
  card: OnChainCard | null
  state: CardChainState
  /** AcademicAnchor.programIssuer(card.programId) now */
  programIssuer: Hex
  /** AcademicAnchor status of the card's basis semester now */
  semesterStatus?: 'MENUNGGU' | 'SELARAS' | 'SELISIH'
  /** optional: the card's storage proven at the latest block anchored on the public chain (@elise/stateproof proveCard) */
  anchored?: AnchoredCardRead
  /** optional: proven at the latest validator-sealed block, for a card the anchored block does not cover yet */
  sealed?: AnchoredCardRead
}

/** StudentCardRegistry storage at a trusted block; a card issued after it reads as all zero (issuedAt 0). */
export type AnchoredCardRead = ProvenAt<Omit<OnChainCard, 'subject' | 'reasonHash'>>

export type CardOutcome = 'aktif' | 'kedaluwarsa' | 'dicabut' | 'digantikan' | 'palsu' | 'tidak-ditemukan'
export type CardCheckId = 'found' | 'integrity' | 'issuer' | 'issuerCurrent' | 'state' | 'enrolment' | 'holder' | 'anchored' | 'sealed'
/** `detail` is plain language for the page; `tech` holds addresses, hashes and contract names ("Rincian teknis"). */
export type CardCheck = { id: CardCheckId; status: 'ok' | 'warn' | 'fail'; detail: string; tech?: string }
export type RevealedField = { field: CardField; label: string; value: string }

export type CardVerification = {
  outcome: CardOutcome
  /** the card is the one the campus issued (hash and signature), whatever its on-chain state */
  authentic: boolean
  /**
   * An `aktif` card whose record is not proven at the block anchored on the public chain (no proof given, proof
   * unavailable, or the card is newer than the last anchor): the answer rests on the consortium RPC alone
   * ("Terverifikasi — menunggu anchor"). Always false for any other outcome.
   */
  provisional: boolean
  checks: CardCheck[]
  trail: ProofTrail
  revealed: RevealedField[]
  hidden: CardField[]
  card: OnChainCard | null
}

const OUTCOME: Record<CardChainState, CardOutcome> = {
  TIDAK_ADA: 'tidak-ditemukan',
  AKTIF: 'aktif',
  KEDALUWARSA: 'kedaluwarsa',
  DICABUT: 'dicabut',
  DIGANTIKAN: 'digantikan',
}

const dateIn = (unix: number, locale: Locale) =>
  new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(new Date(unix * 1000))

const semesterName = (code: number, locale: Locale) => {
  const names = locale === 'en' ? { 1: 'Odd', 2: 'Even', 3: 'Short term' } : { 1: 'Ganjil', 2: 'Genap', 3: 'Pendek' }
  const term = (names as Record<number, string>)[code % 10]
  const year = Math.floor(code / 10)
  return term ? `${term} ${year}/${year + 1}` : `semester ${code}`
}

/**
 * Pure: every decision about a shared KTM package from values already read from the chain. `detail` and field labels
 * are in `locale` (Indonesian unless given); `tech` stays as it is.
 */
export async function verifyCardPackage(pkg: CardPackage, reads: CardChainReads, locale: Locale = 'id'): Promise<CardVerification> {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const dateId = (unix: number) => dateIn(unix, locale)
  const revealed = pkg.entries.filter(isRevealed).map(e => ({ field: e.field, label: cardFieldLabel(e.field, locale), value: e.value }))
  const hidden = pkg.entries.filter(e => !isRevealed(e)).map(e => e.field)
  const checks: CardCheck[] = []
  const add = (id: CardCheckId, status: CardCheck['status'], detail: string, tech?: string) =>
    checks.push(tech ? { id, status, detail, tech } : { id, status, detail })
  const c = reads.card
  if (!c || reads.state === 'TIDAK_ADA') {
    add(
      'found',
      'fail',
      L(`KTM #${pkg.cardId} tidak tercatat di jaringan ELISE`, `Student card #${pkg.cardId} is not recorded on the ELISE network`),
      `StudentCardRegistry.card(${pkg.cardId}) kosong`,
    )
    return {
      outcome: 'tidak-ditemukan',
      authentic: false,
      provisional: false,
      checks,
      trail: proofTrail(undefined, undefined, false),
      revealed,
      hidden,
      card: null,
    }
  }
  add(
    'found',
    'ok',
    L(`KTM #${pkg.cardId} tercatat di jaringan ELISE`, `Student card #${pkg.cardId} is recorded on the ELISE network`),
    `StudentCardRegistry.card(${pkg.cardId})`,
  )

  const claims = claimsOf(pkg, c)
  const same = cardHash(claims).toLowerCase() === c.cardHash.toLowerCase()
  add(
    'integrity',
    same ? 'ok' : 'fail',
    same
      ? L(
          `Isi kartu sama persis dengan sidik jari kartu yang dicatat kampus (${hidden.length} data ditutup pemegang)`,
          `The card content exactly matches the fingerprint the campus recorded (${hidden.length} ${hidden.length === 1 ? 'field' : 'fields'} hidden by the holder)`,
        )
      : L(
          'Isi kartu berbeda dari sidik jari kartu yang dicatat kampus: ada data yang diubah',
          'The card content differs from the fingerprint the campus recorded: some data was changed',
        ),
    `cardHash dihitung ulang dari tautan; tercatat ${c.cardHash}`,
  )
  const signer = await recoverCardSigner(claims, pkg.signature).catch(() => null)
  const signed = sameAddress(signer, c.issuer)
  add(
    'issuer',
    signed ? 'ok' : 'fail',
    signed
      ? L('Ditandatangani kunci resmi kampus yang menerbitkannya', 'Signed with the official key of the issuing campus')
      : L('Tanda tangan kartu bukan dari kunci kampus yang menerbitkannya', "The card's signature is not from the issuing campus's key"),
    `Kunci penerbit ${didOf(c.issuer)}; penanda tangan ${signer ?? 'tidak valid'}`,
  )
  const keyTech = `AcademicAnchor.programIssuer = ${reads.programIssuer}`
  if (sameAddress(reads.programIssuer, c.issuer))
    add('issuerCurrent', 'ok', L('Kunci penerbit masih kunci aktif prodi', "The issuing key is still the programme's active key"), keyTech)
  else
    add(
      'issuerCurrent',
      'warn',
      /^0x0{40}$/i.test(reads.programIssuer)
        ? L(
            'Prodi penerbit sedang dibekukan dewan tata kelola; kartu yang sudah terbit tetap tercatat',
            'The issuing programme is suspended by the governance council; cards already issued stay recorded',
          )
        : L(
            'Kunci prodi sudah diganti sejak kartu terbit; kartu tetap sah karena diterbitkan saat kunci lama aktif',
            "The programme's key has changed since the card was issued; the card stays valid because it was issued while the old key was active",
          ),
      keyTech,
    )

  // The anchored proof: a revocation or replacement recorded by the anchored block is final, whatever the RPC says now;
  // the card's fixed fields must be the anchored ones; later changes (renewal, revocation) wait for the next anchor.
  const proof = anchoredCard(reads, c, pkg.cardId, locale)
  const state: CardChainState = proof?.state ?? reads.state

  const until = dateId(c.validUntil)
  const stateDetail: Record<CardChainState, [CardCheck['status'], string]> = {
    TIDAK_ADA: ['fail', L('Tidak tercatat', 'Not recorded')],
    AKTIF: ['ok', L(`Berlaku sampai ${until}`, `Valid until ${until}`)],
    KEDALUWARSA: [
      'fail',
      L(`Masa berlaku habis ${until}; kampus belum memperpanjangnya`, `Expired on ${until}; the campus has not renewed it`),
    ],
    DICABUT: [
      'fail',
      L(
        `Dicabut kampus${c.revokedAt ? ` pada ${dateId(c.revokedAt)}` : ''}; alasannya tercatat di jaringan`,
        `Revoked by the campus${c.revokedAt ? ` on ${dateId(c.revokedAt)}` : ''}; the reason is recorded on the network`,
      ),
    ],
    DIGANTIKAN: [
      'fail',
      L(
        `Diganti kartu yang lebih baru (#${c.replacedBy}); kartu ini tidak berlaku lagi`,
        `Replaced by a newer card (#${c.replacedBy}); this card is no longer valid`,
      ),
    ],
  }
  const [st, detail] = stateDetail[state]
  add(
    'state',
    st,
    detail,
    `StudentCardRegistry.state = ${CARD_STATE[reads.state].code}${reads.state === 'DICABUT' ? `; hash alasan ${c.reasonHash}` : ''}${
      state !== reads.state ? `; di blok yang tercatat di chain publik: ${CARD_STATE[state].code}` : ''
    }`,
  )

  const basis = L(`laporan semester ${semesterName(c.semesterId, locale)}`, `the ${semesterName(c.semesterId, locale)} semester report`)
  const enrolTech = `Bukti Merkle diperiksa StudentCardRegistry saat kartu terbit; status laporan sekarang ${
    reads.semesterStatus ? REPORT_STATUS[reads.semesterStatus].code : '-'
  }`
  if (reads.semesterStatus === 'SELISIH')
    add(
      'enrolment',
      'warn',
      L(
        `Terdaftar di ${basis} yang terverifikasi kampus dan PDDikti; laporan itu sedang direvisi kampus`,
        `Enrolled in ${basis} verified by the campus and PDDikti; the campus is revising that report`,
      ),
      enrolTech,
    )
  else
    add(
      'enrolment',
      'ok',
      L(
        `Terdaftar di ${basis} yang terverifikasi kampus dan PDDikti (diperiksa saat kartu terbit)`,
        `Enrolled in ${basis} verified by the campus and PDDikti (checked when the card was issued)`,
      ),
      enrolTech,
    )
  add(
    'holder',
    'ok',
    L(
      'Kartu ini tercatat milik dompet digital mahasiswa yang menerimanya',
      "This card is recorded as held by the receiving student's digital wallet",
    ),
    `Identitas digital pemegang ${didOf(c.holder)}`,
  )

  if (proof) add('anchored', proof.status, proof.detail, proof.tech)

  const authentic = same && signed && !proof?.forged
  const outcome: CardOutcome = authentic ? OUTCOME[state] : 'palsu'
  // proven: the anchored block holds this card (a later renewal not yet copied still counts; a mismatch never passes)
  const proven = reads.anchored?.state === 'proven' && reads.anchored.issuedAt !== 0 && proof?.status !== 'fail'
  const sd = reads.sealed
  const holds =
    sd?.state === 'proven' &&
    sd.issuedAt !== 0 &&
    eqHex(sd.cardHash, c.cardHash) &&
    eqHex(sd.programId, c.programId) &&
    sameAddress(sd.holder, c.holder) &&
    sameAddress(sd.issuer, c.issuer) &&
    sd.revokedAt === 0 &&
    sd.replacedBy === 0
  const seal = outcome === 'aktif' ? sealedCheck(reads.anchored, proven, sd, holds, locale) : null
  if (seal) add('sealed', seal.status, seal.detail, seal.tech)
  return {
    outcome,
    authentic,
    provisional: outcome === 'aktif' && !proven,
    checks,
    trail: proofTrail(reads.anchored, sd, holds),
    revealed,
    hidden,
    card: c,
  }
}

const eqHex = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase()
const NO_ANCHOR = {
  id: 'Kartu ini dibaca langsung dari server jaringan ELISE',
  en: 'This card was read directly from the ELISE network server',
}

/** The `anchored` check, plus the state to show when the anchored record overrides the RPC's answer. */
function anchoredCard(
  reads: CardChainReads,
  c: OnChainCard,
  cardId: number,
  locale: Locale,
): { status: CardCheck['status']; detail: string; tech: string; state?: CardChainState; forged?: boolean } | null {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const noAnchor = NO_ANCHOR[locale]
  const a = reads.anchored
  if (!a) return null
  if (a.state === 'unavailable')
    return {
      status: 'warn',
      detail: L(
        `${noAnchor}; salinan di jaringan publik belum bisa diperiksa`,
        `${noAnchor}; the copy on the public chain could not be checked yet`,
      ),
      tech: a.reason,
    }
  const tech = `StudentCardRegistry.cards(${cardId}) dibuktikan dengan eth_getProof di blok konsorsium #${a.blockNumber}, yang hash-nya tercatat di AnchorRegistry chain publik`
  if (a.issuedAt === 0)
    return {
      status: 'warn',
      detail: L(
        `${noAnchor}: kartu terbit setelah salinan terakhir ke jaringan publik; bukti publik tersedia setelah salinan berikutnya`,
        `${noAnchor}: the card was issued after the last copy to the public chain; the public proof is available after the next copy`,
      ),
      tech: `Slot kartu masih kosong di blok #${a.blockNumber} (terakhir yang tercatat di chain publik)`,
    }
  const fixed =
    eqHex(a.cardHash, c.cardHash) && eqHex(a.programId, c.programId) && sameAddress(a.holder, c.holder) && sameAddress(a.issuer, c.issuer)
  // revocation and replacement are permanent: if the anchored block has them, the RPC can't undo them
  const final: CardChainState | undefined = a.revokedAt !== 0 ? 'DICABUT' : a.replacedBy !== 0 ? 'DIGANTIKAN' : undefined
  const hidden = final === 'DICABUT' ? c.revokedAt === 0 : final === 'DIGANTIKAN' ? c.revokedAt === 0 && c.replacedBy === 0 : false
  if (!fixed || hidden)
    return {
      status: 'fail',
      detail: L(
        'Salinan kartu di jaringan publik berbeda dengan jawaban server jaringan ELISE. Jangan percayai kartu ini',
        "The card's copy on the public chain differs from the ELISE network server's answer. Do not trust this card",
      ),
      tech: `${tech}; ${!fixed ? 'cardHash/prodi/pemegang/penerbit berbeda' : `server menyembunyikan status ${CARD_STATE[final as CardChainState].code}`}`,
      ...(final ? { state: final } : {}),
      forged: !fixed,
    }
  const later: string[] = []
  if (a.revokedAt !== c.revokedAt) later.push(L('pencabutan', 'revocation'))
  else if (a.replacedBy !== c.replacedBy) later.push(L('penggantian', 'replacement'))
  if (a.validUntil !== c.validUntil || a.semesterId !== c.semesterId) later.push(L('perpanjangan', 'renewal'))
  if (later.length)
    return {
      status: 'warn',
      detail: L(
        `Kartu cocok dengan salinan di jaringan publik, tetapi ${later.join(' dan ')} terbaru belum tersalin; periksa lagi setelah salinan berikutnya`,
        `The card matches the copy on the public chain, but the latest ${later.join(' and ')} has not been copied yet; check again after the next copy`,
      ),
      tech,
    }
  return {
    status: 'ok',
    detail: L(
      'Isi, pemegang, penerbit, dan status kartu cocok dengan salinan catatan ELISE di jaringan publik',
      "The card's content, holder, issuer and status match the copy of the ELISE record on the public chain",
    ),
    tech,
  }
}

/** Whether a photo's SHA-256 equals the revealed `foto` field; null when the holder kept the photo hidden. */
export function photoMatches(pkg: CardPackage, sha256: Hex): boolean | null {
  const e = pkg.entries.find(x => x.field === 'foto')
  return e && isRevealed(e) ? e.value.toLowerCase() === sha256.toLowerCase() : null
}
