// The holder's diploma package and the link they share. The campus hands the holder the full package (v2: the signed
// VC, every course disclosure and the yudisium proof). A shared link travels in the URL fragment, which browsers never
// send to a server, and carries a compact v3 form small enough for a QR code:
//
//   <base64url(JSON of the short text fields)>.<base64url(every hash, salt and the signature as raw bytes)>
//
// It leaves out what the verifier reads from DiplomaSBT (issuer key, holder wallet, program, graduation semester and
// its root, the yudisium subject) or what is the same in every ELISE diploma (context, types, proof type, the yudisium
// course code), and only the courses the holder opens travel as disclosures; the rest are their signed digests.
// `diplomaPackageOf` rebuilds the exact signed VC from the link and the token's on-chain record, so the verifier
// decides on the same package the campus signed: anything changed in the link changes the VC hash.
// Contract addresses are deliberately not part of it: a verifier uses the network it already trusts.
import { LULUS, YUDISIUM } from '@elise/hashing'
import { bytesToHex, type Hex, hexToBytes } from 'viem'
import { asObject, encodeJson, fromBase64Url, isIntIn, toBase64Url } from './base64url.ts'
import { addressOfDid, didOf } from './did.ts'
import type { CourseDisclosure } from './disclosure.ts'
import {
  DIPLOMA_PROOF_PURPOSE,
  DIPLOMA_PROOF_TYPE,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  type DiplomaSource,
  type DiplomaVC,
  type ReportRecord,
} from './vc.ts'
import type { OnChainCredential } from './verify.ts'

/** The YUDISIUM record DiplomaSBT checked at mint, with its proof against the graduation semester's root. */
export type GraduationProof = { record: ReportRecord; proof: Hex[] }

/** Everything the holder keeps (campus-adapter `GET /diplomas/:id`). */
export type DiplomaPackage = { v: 2; tokenId: number; vc: DiplomaVC; disclosures: CourseDisclosure[]; graduation: GraduationProof }

/** The same package revealing only the chosen courses (by index into `disclosures`). */
export const selectDisclosures = (pkg: DiplomaPackage, keep: number[]): DiplomaPackage => ({
  ...pkg,
  disclosures: pkg.disclosures.filter((_, i) => keep.includes(i)),
})

/** A revealed course in a link: its record without the salted NIM hash (that comes from the semester's source). */
export type SharedDisclosure = Omit<CourseDisclosure, 'record'> & { record: Omit<ReportRecord, 'nimHash'> }

/** A decoded link: the package minus what the chain supplies. `null` in `sources` is the graduation semester. */
export type SharedDiploma = {
  v: 3
  tokenId: number
  id: string
  validFrom: string
  issuerName: string
  awardingBody: string
  name: string
  title: string
  credits: number
  gpa: string
  courseCount: number
  courseDigests: Hex[]
  sources: (DiplomaSource | null)[]
  signature: Hex
  graduation: { credits: number; scoreX100: number; version: number; proof: Hex[] }
  disclosures: SharedDisclosure[]
}

/** DiplomaSBT's answer for the token: its credential record and the wallet holding it. */
export type DiplomaToken = { credential: OnChainCredential; owner: Hex }

export const isHex32 = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)
export const isReportRecord = (v: unknown): v is ReportRecord => {
  const r = asObject(v)
  return (
    isHex32(r.nimHash) &&
    typeof r.courseCode === 'string' &&
    Number.isInteger(r.credits) &&
    typeof r.letterGrade === 'string' &&
    Number.isInteger(r.scoreX100) &&
    Number.isInteger(r.version)
  )
}
export const isProof = (p: unknown): p is Hex[] => Array.isArray(p) && p.every(isHex32)

function assume(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`Paket ijazah tidak bisa dibagikan: ${what}`)
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * The link fragment for a holder package (usually after `selectDisclosures`). Throws when the package does not have
 * the shape every ELISE diploma has (it could not be rebuilt from the link and the chain).
 */
export function encodeDiplomaPackage(p: DiplomaPackage): string {
  const { vc } = p
  const s = vc.credentialSubject
  const { achieved, elise } = s
  assume(same(vc['@context'], DIPLOMA_VC_CONTEXT) && same(vc.type, DIPLOMA_VC_TYPE), 'jenis VC tidak dikenal')
  assume(!!addressOfDid(vc.issuer.id) && !!addressOfDid(s.id), 'penerbit atau pemegang bukan did:ethr')
  assume(
    !!vc.proof &&
      /^0x[0-9a-fA-F]{130}$/.test(vc.proof.proofValue) &&
      vc.proof.type === DIPLOMA_PROOF_TYPE &&
      vc.proof.proofPurpose === DIPLOMA_PROOF_PURPOSE &&
      vc.proof.created === vc.validFrom &&
      vc.proof.verificationMethod === `${vc.issuer.id}#controller`,
    'blok tanda tangan tidak standar',
  )
  assume(achieved.semesterId === elise.semesterId, 'semester yudisium tidak konsisten')
  const g = p.graduation.record
  assume(g.courseCode === YUDISIUM && g.letterGrade === LULUS && g.nimHash === elise.subject, 'record yudisium tidak standar')
  const isGrad = (x: DiplomaSource) => x.semesterId === elise.semesterId && x.root === elise.sourceRoot && x.nimHash === elise.subject
  const nimHashOf = (semesterId: number) => elise.sources.find(x => x.semesterId === semesterId)?.nimHash
  for (const d of p.disclosures) assume(d.record.nimHash === nimHashOf(d.semesterId), `record ${d.record.courseCode} bukan milik pemegang`)

  const hashes = [
    ...achieved.courseDigests,
    ...elise.sources.flatMap(x => [x.root, x.nimHash]),
    ...p.graduation.proof,
    ...p.disclosures.flatMap(d => [d.salt, ...d.proof]),
  ]
  assume(hashes.every(isHex32), 'ada hash yang bukan 32 byte')
  const bytes: Hex[] = [vc.proof.proofValue, ...achieved.courseDigests]
  const sources = elise.sources.map(x => {
    if (isGrad(x)) return 0
    bytes.push(x.root, x.nimHash)
    return x.semesterId
  })
  bytes.push(...p.graduation.proof)
  const disclosures = p.disclosures.map(d => {
    bytes.push(d.salt, ...d.proof)
    const r = d.record
    return [d.semesterId, d.title, r.courseCode, r.credits, r.letterGrade, r.scoreX100, r.version, d.proof.length]
  })
  const meta = {
    v: 3,
    t: p.tokenId,
    i: vc.id,
    f: vc.validFrom,
    n: vc.issuer.name,
    ...(achieved.awardingBody === vc.issuer.name ? {} : { b: achieved.awardingBody }),
    s: [s.name, achieved.title, achieved.credits, achieved.gpa, achieved.courseCount, achieved.courseDigests.length],
    o: sources,
    y: [g.credits, g.scoreX100, g.version, p.graduation.proof.length],
    d: disclosures,
  }
  const raw = new Uint8Array(bytes.reduce((n, h) => n + (h.length - 2) / 2, 0))
  let at = 0
  for (const h of bytes) {
    const b = hexToBytes(h)
    raw.set(b, at)
    at += b.length
  }
  return `${encodeJson(meta)}.${toBase64Url(raw)}`
}

const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max
const SMALL = 1_000_000

/** Accepts the bare fragment or a full link. Throws on anything that is not a complete v3 diploma link. */
export function decodeDiplomaPackage(input: string): SharedDiploma {
  const fragment = input.trim().replace(/^[^#]*#/, '')
  const dot = fragment.indexOf('.')
  let meta: Record<string, unknown>
  let raw: Uint8Array
  try {
    const head = dot < 0 ? fragment : fragment.slice(0, dot)
    meta = asObject(JSON.parse(new TextDecoder().decode(fromBase64Url(head)))) as Record<string, unknown>
    raw = dot < 0 ? new Uint8Array() : fromBase64Url(fragment.slice(dot + 1))
  } catch {
    throw new Error('Bukan paket ijazah ELISE, atau terpotong saat disalin')
  }
  if (!('v' in meta)) throw new Error('Bukan paket ijazah ELISE, atau terpotong saat disalin')
  if (meta.v !== 3) throw new Error(`Versi paket ijazah tidak dikenal: ${String(meta.v)}`)
  try {
    if (dot < 0 || !/^[A-Za-z0-9_-]*$/.test(fragment.slice(dot + 1))) throw new Error('bytes')
    let at = 0
    const take = (n: number): Hex => {
      if (at + n > raw.length) throw new Error('pendek')
      const h = bytesToHex(raw.slice(at, at + n))
      at += n
      return h
    }
    const takeMany = (count: unknown) => {
      if (!isIntIn(count, 0, 256)) throw new Error('jumlah')
      return Array.from({ length: count }, () => take(32))
    }
    const s = meta.s
    const y = meta.y
    if (!isIntIn(meta.t, 1, Number.MAX_SAFE_INTEGER)) throw new Error('t')
    if (!isText(meta.i, 200) || !isText(meta.f, 64) || !isText(meta.n, 200)) throw new Error('teks')
    if (meta.b !== undefined && !isText(meta.b, 200)) throw new Error('b')
    if (!Array.isArray(s) || s.length !== 6 || !isText(s[0], 200) || !isText(s[1], 200) || !isText(s[3], 16)) throw new Error('s')
    if (!isIntIn(s[2], 0, SMALL) || !isIntIn(s[4], 0, SMALL)) throw new Error('s')
    if (!Array.isArray(meta.o) || !meta.o.every(x => isIntIn(x, 0, 99_999))) throw new Error('o')
    if (!Array.isArray(y) || y.length !== 4 || !y.every(x => isIntIn(x, 0, SMALL))) throw new Error('y')
    if (!Array.isArray(meta.d)) throw new Error('d')

    const signature = take(65)
    const courseDigests = takeMany(s[5])
    const sources = (meta.o as number[]).map(semesterId => (semesterId === 0 ? null : { semesterId, root: take(32), nimHash: take(32) }))
    const graduation = { credits: y[0] as number, scoreX100: y[1] as number, version: y[2] as number, proof: takeMany(y[3]) }
    const disclosures = meta.d.map((e: unknown): SharedDisclosure => {
      if (!Array.isArray(e) || e.length !== 8) throw new Error('d')
      const [semesterId, title, courseCode, credits, letterGrade, scoreX100, version, depth] = e
      if (!isIntIn(semesterId, 1, 99_999) || !isText(title, 300) || !isText(courseCode, 64) || !isText(letterGrade, 16))
        throw new Error('d')
      if (!isIntIn(credits, 0, SMALL) || !isIntIn(scoreX100, 0, SMALL) || !isIntIn(version, 0, SMALL)) throw new Error('d')
      const salt = take(32)
      return { salt, semesterId, title, record: { courseCode, credits, letterGrade, scoreX100, version }, proof: takeMany(depth) }
    })
    if (at !== raw.length) throw new Error('sisa')
    return {
      v: 3,
      tokenId: meta.t,
      id: meta.i,
      validFrom: meta.f,
      issuerName: meta.n,
      awardingBody: (meta.b as string | undefined) ?? meta.n,
      name: s[0],
      title: s[1],
      credits: s[2],
      gpa: s[3],
      courseCount: s[4],
      courseDigests,
      sources,
      signature,
      graduation,
      disclosures,
    }
  } catch {
    throw new Error('Paket ijazah tidak lengkap')
  }
}

const ZERO32 = `0x${'0'.repeat(64)}` as Hex
const ZERO_ADDRESS = `0x${'0'.repeat(40)}` as Hex

/**
 * The full holder package a link stands for, with the issuer, holder, program and graduation semester taken from the
 * token's on-chain record. A token that does not exist rebuilds with zeros; verification then fails at `found`.
 */
export function diplomaPackageOf(shared: SharedDiploma, token: DiplomaToken | null): DiplomaPackage {
  const c = token?.credential
  const issuer = c?.issuer ?? ZERO_ADDRESS
  const subject = c?.subject ?? ZERO32
  const semesterId = c?.semesterId ?? 0
  const sourceRoot = c?.sourceRoot ?? ZERO32
  const sources = shared.sources.map(x => x ?? { semesterId, root: sourceRoot, nimHash: subject })
  const nimHashOf = (sem: number) => sources.find(x => x.semesterId === sem)?.nimHash ?? ZERO32
  const issuerDid = didOf(issuer)
  const vc: DiplomaVC = {
    '@context': [...DIPLOMA_VC_CONTEXT],
    type: [...DIPLOMA_VC_TYPE],
    id: shared.id,
    issuer: { id: issuerDid, name: shared.issuerName },
    validFrom: shared.validFrom,
    credentialSubject: {
      id: didOf(token?.owner ?? ZERO_ADDRESS),
      name: shared.name,
      achieved: {
        title: shared.title,
        awardingBody: shared.awardingBody,
        semesterId,
        credits: shared.credits,
        gpa: shared.gpa,
        courseCount: shared.courseCount,
        courseDigests: shared.courseDigests,
      },
      elise: { programId: c?.programId ?? ZERO32, semesterId, sourceRoot, subject, sources },
    },
    proof: {
      type: DIPLOMA_PROOF_TYPE,
      created: shared.validFrom,
      verificationMethod: `${issuerDid}#controller`,
      proofPurpose: DIPLOMA_PROOF_PURPOSE,
      proofValue: shared.signature,
    },
  }
  const g = shared.graduation
  return {
    v: 2,
    tokenId: shared.tokenId,
    vc,
    disclosures: shared.disclosures.map(d => ({ ...d, record: { nimHash: nimHashOf(d.semesterId), ...d.record } })),
    graduation: {
      record: {
        nimHash: subject,
        courseCode: YUDISIUM,
        credits: g.credits,
        letterGrade: LULUS,
        scoreX100: g.scoreX100,
        version: g.version,
      },
      proof: g.proof,
    },
  }
}
