// Everything a verifier decides about a diploma package, as one pure function over values already read from
// the chain. The caller (browser page, service, test) only does I/O: see reads.ts for the consortium reads and
// @elise/stateproof for the anchored proof.
import { LULUS, YUDISIUM } from '@elise/hashing'
import type { Hex } from 'viem'
import { addressOfDid, sameAddress } from './did.ts'
import { checkDisclosure, recordLeaf, verifyMerkle } from './disclosure.ts'
import type { Locale } from './labels.ts'
import type { DiplomaPackage } from './package.ts'
import { type ProofTrail, type ProvenAt, proofTrail, sealedCheck } from './proof.ts'
import { recoverIssuer, vcHash } from './vc.ts'

/** DiplomaSBT.credential(tokenId). */
export type OnChainCredential = {
  credentialHash: Hex
  programId: Hex
  sourceRoot: Hex
  reasonHash: Hex
  subject: Hex
  issuer: Hex
  semesterId: number
  revoked: boolean
}

/** AcademicAnchor.history + alignedRoot for one source semester of the package's program. */
export type SourceHistory = { semesterId: number; issuerRoots: Hex[]; authorityRoots: Hex[]; alignedRoot: Hex }

/** The SBT's storage proven at a trusted block: the latest anchored one, or the latest validator-sealed one (@elise/stateproof). */
export type AnchoredRead = ProvenAt<{ credentialHash: Hex; owner: Hex; issuer: Hex; revoked: boolean }>

export type DiplomaChainReads = {
  /** null when the token does not exist */
  credential: OnChainCredential | null
  owner: Hex | null
  /** AcademicAnchor.programIssuer(programId) now */
  programIssuer: Hex
  histories: SourceHistory[]
  /** optional: without it the `anchored` check is left out */
  anchored?: AnchoredRead
  /** optional: proven at the latest validator-sealed block, for a token the anchored block does not cover yet */
  sealed?: AnchoredRead
}

export type CheckId =
  | 'found'
  | 'issuer'
  | 'issuerCurrent'
  | 'credentialHash'
  | 'notRevoked'
  | 'graduation'
  | 'gpa'
  | 'sources'
  | 'sourcesCurrent'
  | 'disclosures'
  | 'holder'
  | 'anchored'
  | 'sealed'

export type CheckStatus = 'ok' | 'warn' | 'fail'
export type Check = { id: CheckId; status: CheckStatus; detail: string }
export type DisclosureResult = { index: number; semesterId: number; courseCode: string; title: string; ok: boolean; reason?: string }

/**
 * The headline. `valid` only when no check failed AND the token is proven at the block anchored on the public chain;
 * `provisional` when no check failed but that proof is missing, unavailable, or the token is newer than the last
 * anchor: every answer then comes from the consortium RPC alone ("Terverifikasi — menunggu anchor").
 */
export type DiplomaOutcome = 'valid' | 'provisional' | 'revoked' | 'notFound' | 'invalid'

export type DiplomaVerification = {
  /** no check failed (warnings allowed); see `outcome` for whether it is also proven at the anchored block */
  valid: boolean
  outcome: DiplomaOutcome
  /** no check failed, but the anchored proof is not in: the result rests on the consortium RPC alone */
  provisional: boolean
  vcHash: Hex
  checks: Check[]
  trail: ProofTrail
  disclosures: DisclosureResult[]
  /** courses committed in the VC that the holder did not reveal */
  hiddenCourses: number
}

const eq = (a: string | undefined, b: string | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** `detail` and disclosure reasons are in `locale` (Indonesian unless given). */
export async function verifyDiplomaPackage(
  pkg: DiplomaPackage,
  reads: DiplomaChainReads,
  locale: Locale = 'id',
): Promise<DiplomaVerification> {
  const L = (id: string, en: string) => (locale === 'en' ? en : id)
  const hash = vcHash(pkg.vc)
  const subject = pkg.vc.credentialSubject
  const { achieved, elise } = subject
  const checks: Check[] = []
  const add = (id: CheckId, status: CheckStatus, detail: string) => checks.push({ id, status, detail })
  const pass = (id: CheckId, cond: boolean, ok: string, bad: string) => add(id, cond ? 'ok' : 'fail', cond ? ok : bad)

  const disclosures: DisclosureResult[] = pkg.disclosures.map((d, index) => {
    const r = checkDisclosure(pkg.vc, d, locale)
    const base = { index, semesterId: d.semesterId, courseCode: d.record.courseCode, title: d.title }
    return r.ok ? { ...base, ok: true } : { ...base, ok: false, reason: r.reason }
  })
  const hiddenCourses = Math.max(0, achieved.courseCount - pkg.disclosures.length)

  const cred = reads.credential
  if (!cred) {
    add('found', 'fail', L(`Ijazah #${pkg.tokenId} tidak ada di jaringan`, `Diploma #${pkg.tokenId} does not exist on the network`))
    return {
      valid: false,
      outcome: 'notFound',
      provisional: false,
      vcHash: hash,
      checks,
      trail: proofTrail(undefined, undefined, false),
      disclosures,
      hiddenCourses,
    }
  }
  add('found', 'ok', L(`Ijazah #${pkg.tokenId} tercatat di DiplomaSBT`, `Diploma #${pkg.tokenId} is recorded in DiplomaSBT`))

  const signer = await recoverIssuer(pkg.vc).catch(() => null)
  pass(
    'issuer',
    sameAddress(signer, cred.issuer) && sameAddress(addressOfDid(pkg.vc.issuer.id), cred.issuer),
    L(
      `Ditandatangani kunci kampus yang mencetak ijazah (${cred.issuer})`,
      `Signed with the key of the campus that minted the diploma (${cred.issuer})`,
    ),
    L(
      `Tanda tangan VC (${signer ?? 'tidak valid'}) bukan kunci kampus yang mencetak ijazah (${cred.issuer})`,
      `The VC signature (${signer ?? 'invalid'}) is not the key of the campus that minted the diploma (${cred.issuer})`,
    ),
  )
  if (sameAddress(reads.programIssuer, cred.issuer))
    add('issuerCurrent', 'ok', L('Kunci penerbit masih kunci aktif prodi', "The issuing key is still the programme's active key"))
  else
    add(
      'issuerCurrent',
      'warn',
      L(
        `Kunci prodi sudah diganti (sekarang ${reads.programIssuer}); ijazah tetap sah karena diterbitkan saat kunci lama aktif`,
        `The programme's key has changed (now ${reads.programIssuer}); the diploma stays valid because it was issued while the old key was active`,
      ),
    )

  pass(
    'credentialHash',
    eq(hash, cred.credentialHash),
    L('Isi VC sama persis dengan hash yang dicetak', 'The VC content exactly matches the minted hash'),
    L('Isi VC berbeda dari hash yang dicetak (VC diubah)', 'The VC content differs from the minted hash (the VC was altered)'),
  )
  pass(
    'notRevoked',
    !cred.revoked,
    L('Tidak pernah dicabut', 'Never revoked'),
    L(`Ijazah dicabut (hash alasan ${cred.reasonHash})`, `The diploma was revoked (reason hash ${cred.reasonHash})`),
  )

  const gradSource = elise.sources.find(s => s.semesterId === elise.semesterId)
  pass(
    'graduation',
    eq(cred.programId, elise.programId) &&
      cred.semesterId === elise.semesterId &&
      achieved.semesterId === elise.semesterId &&
      eq(cred.sourceRoot, elise.sourceRoot) &&
      eq(cred.subject, elise.subject) &&
      eq(gradSource?.nimHash, elise.subject) &&
      eq(gradSource?.root, elise.sourceRoot),
    L(
      `Kelulusan semester ${elise.semesterId} sesuai catatan mint (prodi, root, subjek)`,
      `Graduation in semester ${elise.semesterId} matches the mint record (programme, root, subject)`,
    ),
    L(
      'Data kelulusan di VC tidak sesuai dengan yang diperiksa kontrak saat mint',
      'The graduation data in the VC does not match what the contract checked at mint',
    ),
  )

  const g = pkg.graduation
  const gpaX100 = Math.round(Number(achieved.gpa) * 100)
  pass(
    'gpa',
    eq(g.record.nimHash, elise.subject) &&
      g.record.courseCode === YUDISIUM &&
      g.record.letterGrade === LULUS &&
      g.record.scoreX100 === gpaX100 &&
      verifyMerkle(elise.sourceRoot, recordLeaf(g.record), g.proof),
    L(
      `IPK ${achieved.gpa} sama dengan record yudisium di laporan yang disepakati`,
      `GPA ${achieved.gpa} matches the graduation (yudisium) record in the agreed report`,
    ),
    L(
      'IPK di VC tidak cocok dengan record yudisium di laporan yang disepakati',
      'The GPA in the VC does not match the graduation (yudisium) record in the agreed report',
    ),
  )

  const histories = elise.sources.map(s => ({ s, h: reads.histories.find(h => h.semesterId === s.semesterId) }))
  const unagreed = histories.filter(({ s, h }) => !h?.issuerRoots.some(r => eq(r, s.root)) || !h.authorityRoots.some(r => eq(r, s.root)))
  pass(
    'sources',
    unagreed.length === 0 && elise.sources.length > 0,
    L(
      `Semua ${elise.sources.length} laporan sumber pernah dikirim kampus dan diperiksa PDDikti dengan root yang sama`,
      `All ${elise.sources.length} source reports were sent by the campus and checked by PDDikti with the same root`,
    ),
    L(
      `Laporan sumber tidak pernah disepakati: semester ${unagreed.map(x => x.s.semesterId).join(', ') || '-'}`,
      `Source reports never agreed: semester ${unagreed.map(x => x.s.semesterId).join(', ') || '-'}`,
    ),
  )
  const revised = histories.filter(({ s, h }) => h && !eq(h.alignedRoot, s.root)).map(x => x.s.semesterId)
  if (revised.length)
    add(
      'sourcesCurrent',
      'warn',
      L(
        `Laporan semester ${revised.join(', ')} sudah direvisi sesudah ijazah terbit`,
        `Semester reports ${revised.join(', ')} were revised after the diploma was issued`,
      ),
    )
  else
    add(
      'sourcesCurrent',
      'ok',
      L(
        'Laporan sumber belum pernah direvisi sejak ijazah terbit',
        'The source reports have not been revised since the diploma was issued',
      ),
    )

  const badCourses = disclosures.filter(d => !d.ok)
  pass(
    'disclosures',
    badCourses.length === 0 && pkg.disclosures.length <= achieved.courseCount,
    pkg.disclosures.length
      ? L(
          `${pkg.disclosures.length} mata kuliah yang dibuka cocok dengan VC dan laporan semesternya`,
          `${pkg.disclosures.length} revealed courses match the VC and their semester reports`,
        )
      : L('Tidak ada mata kuliah yang dibuka', 'No courses revealed'),
    badCourses.length
      ? L(
          `Mata kuliah tidak valid: ${badCourses.map(d => `${d.courseCode} (${d.reason})`).join('; ')}`,
          `Invalid courses: ${badCourses.map(d => `${d.courseCode} (${d.reason})`).join('; ')}`,
        )
      : L('Jumlah mata kuliah yang dibuka melebihi yang ditandatangani', 'More courses are revealed than were signed'),
  )

  const holder = addressOfDid(subject.id)
  pass(
    'holder',
    sameAddress(reads.owner, holder),
    L(`Dipegang dompet ${holder}`, `Held by wallet ${holder}`),
    L(`Pemegang token (${reads.owner ?? '-'}) bukan ${subject.id}`, `The token holder (${reads.owner ?? '-'}) is not ${subject.id}`),
  )

  const a = reads.anchored
  if (a?.state === 'unavailable')
    add(
      'anchored',
      'warn',
      L(`Bukti dari blok yang di-anchor tidak tersedia: ${a.reason}`, `The proof from the anchored block is not available: ${a.reason}`),
    )
  else if (a && BigInt(a.credentialHash) === 0n)
    add(
      'anchored',
      'warn',
      L(
        `Belum tercakup anchor terakhir (blok ${a.blockNumber}); periksa lagi setelah anchor berikutnya`,
        `Not yet covered by the latest anchor (block ${a.blockNumber}); check again after the next anchor`,
      ),
    )
  else if (a) {
    const ok =
      eq(a.credentialHash, hash) && sameAddress(a.owner, holder) && sameAddress(a.issuer, cred.issuer) && !(a.revoked && !cred.revoked)
    pass(
      'anchored',
      ok,
      L(
        `Terbukti di blok konsorsium ${a.blockNumber} yang hash-nya tercatat di chain publik`,
        `Proven at consortium block ${a.blockNumber}, whose hash is recorded on the public chain`,
      ),
      L(
        `Storage di blok yang di-anchor (${a.blockNumber}) berbeda dari jawaban RPC konsorsium`,
        `Storage at the anchored block (${a.blockNumber}) differs from the consortium RPC's answer`,
      ),
    )
  }

  const anchoredOk = checks.find(c => c.id === 'anchored')?.status === 'ok'
  const sd = reads.sealed
  const holds =
    sd?.state === 'proven' &&
    eq(sd.credentialHash, hash) &&
    sameAddress(sd.owner, holder) &&
    sameAddress(sd.issuer, cred.issuer) &&
    !sd.revoked &&
    !cred.revoked
  const seal = sealedCheck(a, anchoredOk, sd, holds, locale)
  if (seal) add('sealed', seal.status, seal.detail)

  const valid = checks.every(c => c.status !== 'fail')
  const failed = (id: CheckId) => checks.some(c => c.id === id && c.status === 'fail')
  const provisional = valid && !anchoredOk
  const outcome: DiplomaOutcome = failed('notRevoked') ? 'revoked' : !valid ? 'invalid' : provisional ? 'provisional' : 'valid'
  return { valid, outcome, provisional, vcHash: hash, checks, trail: proofTrail(a, sd, holds), disclosures, hiddenCourses }
}
