// The demo story, told only through the services' HTTP APIs (the same calls a portal would make, with the same
// short-lived service tokens): KSA reports and PDDikti attests → SELARAS; a graduate's yudisium → report → attest →
// diploma → anchored; KSB reports; digital KTMs for the enrolled students (one revoked: a student who left); then KSB
// revises a grade (with the evidence notarized in DocumentRegistry) → SELISIH until PDDikti checks again. Siti's
// yudisium carries its SK, likewise notarized. Then payments and funds:
// tariffs per fee type, UKT and wisuda paid and booked, one payment the campus never books, two funders (KIP Kuliah from
// Puslapdik, a provincial scholarship) paying out, and Siti's UKT charged twice with her own payment refunded.
// Governance runs alongside: the superadmin proposes a longer KTM validity first (with its reason), it is executed once
// its timelock is over at the end of the story, and a second proposal (onboarding a second partner bank) is left in its
// timelock.

import { randomBytes } from 'node:crypto'
import { programIdOf } from '@elise/chain'
import {
  type CardHolderPackage,
  DEFAULT_REVEALED,
  type DiplomaPackage,
  encodeCardPackage,
  encodeDiplomaPackage,
  encodeGradePackage,
  encodeKwitansi,
  gradePackageFromProof,
  selectDisclosures,
  shareCard,
} from '@elise/credentials'
import { amountCommitment, NIK_ATTRIBUTE, NIK_VALIDITY_SEC, nikCommitment, type PaymentRecord, receiptHash } from '@elise/hashing'
import type { WalletContext } from '@elise/hashing/contexts'
import {
  ACKNOWLEDGE_TYPES,
  didDomain,
  FILE_OBJECTION_TYPES,
  fundDomain,
  objectionDomain,
  SET_ATTRIBUTE_TYPES,
} from '@elise/hashing/typed-data'
import { DEMO_RESIDENTS } from '@elise/mock-dukcapil'
import { PREVIOUS_SEMESTER, SEMESTER } from '@elise/mock-siakad'
import {
  ANCHORING_AUDIENCE,
  ATTESTER_AUDIENCE,
  BANK_GATEWAY_AUDIENCE,
  campusAudience,
  GOVERNANCE_AUDIENCE,
  IDENTITY_AUDIENCE,
  KIP_AUDIENCE,
  signServiceToken,
  type TokenSubject,
} from '@elise/service-auth'
import type { Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { demoPdf, uploadDocument } from './documents.ts'
import { addr, devKey, KSA, KSB, SECOND_BANK_INDEX, studentKey } from './parties.ts'

export type ServiceUrls = {
  siakad: string
  feeder: string
  campusA: string
  campusB: string
  attester: string
  anchoring: string
  bank: string
  gateway: string
  /** one funder service (services/kip-service) per funder code */
  funds: Record<string, string>
  dukcapil: string
  identity: string
  governance: string
  scanner: string
}

/** SERVICE_AUTH_SECRET of each service that checks tokens; fresh per run. */
export type ServiceSecrets = {
  campusA: string
  campusB: string
  attester: string
  anchoring: string
  gateway: string
  /** per funder code */
  funds: Record<string, string>
  identity: string
  governance: string
  scanner: string
}

/** A service URL plus a fresh bearer token for every call to it. */
export type Endpoint = { url: string; token: () => string }

/**
 * The calls the seeder makes: campus admins at their own adapter, PDDikti at the attester and anchoring-job, LLDIKTI and
 * the KSA admin at the bank gateway, each funder at its own funder service. The mock bank's virtual account is open.
 */
export type Services = {
  siakad: string
  bank: string
  anchoring: Endpoint
  campusA: Endpoint
  campusB: Endpoint
  attester: Endpoint
  gateway: Endpoint
  gatewayCampusA: Endpoint
  /** a student at their own program's campus-adapter (to relay a demo student's signed objection) */
  campusStudent: (program: string, nim: string) => Endpoint
  /** each funder at its own service, plus a student token there (to relay a demo student's acknowledgement) */
  funds: Record<string, { funder: Endpoint; student: (nim: string, program: string) => Endpoint }>
  /** the identity relayer, as a student (to relay a demo student's NIK binding) */
  identity: { student: (nim: string, program: string) => Endpoint }
  /** the governance service, as the superadmin */
  governance: Endpoint
}

const endpoint = (url: string, secret: string, subject: TokenSubject & { aud: string }): Endpoint => ({
  url,
  token: () => signServiceToken(secret, subject),
})

const ADMIN_KSA = { sub: 'admin.ksa', role: 'admin', program: KSA } as const

/** Endpoints signed as the portal's demo accounts, each with its service's own secret. */
export function servicesFor(url: ServiceUrls, secrets: ServiceSecrets): Services {
  return {
    siakad: url.siakad,
    bank: url.bank,
    anchoring: endpoint(url.anchoring, secrets.anchoring, { sub: 'pddikti', role: 'pemerintah', aud: ANCHORING_AUDIENCE }),
    campusA: endpoint(url.campusA, secrets.campusA, { ...ADMIN_KSA, aud: campusAudience(KSA) }),
    campusB: endpoint(url.campusB, secrets.campusB, { sub: 'admin.ksb', role: 'admin', program: KSB, aud: campusAudience(KSB) }),
    attester: endpoint(url.attester, secrets.attester, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE }),
    gateway: endpoint(url.gateway, secrets.gateway, { sub: 'lldikti', role: 'pemerintah', aud: BANK_GATEWAY_AUDIENCE }),
    gatewayCampusA: endpoint(url.gateway, secrets.gateway, { ...ADMIN_KSA, aud: BANK_GATEWAY_AUDIENCE }),
    campusStudent: (program, nim) =>
      endpoint(program === KSA ? url.campusA : url.campusB, program === KSA ? secrets.campusA : secrets.campusB, {
        sub: nim,
        role: 'mahasiswa',
        program,
        nim,
        aud: campusAudience(program),
      }),
    identity: {
      student: (nim: string, program: string) =>
        endpoint(url.identity, secrets.identity, { sub: nim, role: 'mahasiswa', program, nim, aud: IDENTITY_AUDIENCE }),
    },
    governance: endpoint(url.governance, secrets.governance, {
      sub: 'superadmin',
      role: 'pemerintah',
      perms: ['superadmin'],
      aud: GOVERNANCE_AUDIENCE,
    }),
    funds: Object.fromEntries(
      Object.entries(url.funds).map(([code, u]) => {
        const secret = secrets.funds[code] as string
        return [
          code,
          {
            funder: endpoint(u, secret, { sub: code.toLowerCase(), role: 'pemerintah', aud: KIP_AUDIENCE }),
            student: (nim: string, program: string) =>
              endpoint(u, secret, { sub: nim, role: 'mahasiswa', program, nim, aud: KIP_AUDIENCE }),
          },
        ]
      }),
    ),
  }
}

export type DemoStory = {
  nim: string
  name: string
  holder: Hex
  tokenId: number
  anchoredBlock: number
  /** fragments (after `#`) of the shareable links; the verifier host is added when printing */
  diplomaFragment: string
  gradeFragment: string
  gradeCourse: string
  revisedProgram: string
  revisedSemester: number
  /** consortium head after seeding; a chain behind this lost state */
  headAfterSeed: number
  /** the payment part of the story (absent in demo.json files written before it existed) */
  payments?: PaymentStory
  /** digital KTMs (absent in demo.json files written before they existed) */
  ktm?: CardStory
  /** notarized documents (absent in demo.json files written before they existed) */
  documents?: DocumentStory
  /** grade objections (absent in demo.json files written before they existed) */
  objections?: ObjectionStory
  /** the student whose NIK is bound to her DID (absent in demo.json files written before it existed) */
  identity?: IdentityStory
  /** council proposals (absent in demo.json files written before governance existed) */
  governance?: GovernanceStory
}

export type GovernanceStory = {
  /** proposed at the start of the story, executed after its timelock at the end */
  executed: { id: number; summary: string; reason: string }
  /** left in its timelock (harmless if executed later) */
  queued: { id: number; summary: string; reason: string; eta: number | null }
}

/** The two documents the story notarizes; the files themselves are DEMO_DOCUMENTS (rebuilt identically each run). */
export type DocumentStory = {
  sk: { program: string; nim: string; sha256: Hex; name: string }
  evidence: { program: string; semester: number; sha256: Hex; name: string }
}

export type ObjectionStory = {
  /** filed by the student's wallet, not yet answered */
  open: { id: number; nim: string; program: string; course: string }
  /** answered and resolved by the campus */
  resolved: { id: number; nim: string; program: string; course: string; outcome: string }
}

export type IdentityStory = { nim: string; name: string; did: string }

export type CardStory = {
  /** KTMs issued: KSA's enrolled students and KSB's */
  issued: { nim: string; name: string; program: string; cardId: number }[]
  /** an active card, shared with NIM and e-mail hidden */
  active: { nim: string; name: string; cardId: number; fragment: string }
  /** the card of a student who left, revoked with a reason */
  revoked: { nim: string; name: string; cardId: number; reason: string; fragment: string }
}

export type PaymentStory = {
  /** receipts booked by both sides */
  matched: number
  /** settled by the bank, never booked by the campus */
  hidden: { nim: string; receipt: Hex; kwitansiFragment: string }
  /** Siti's own UKT payment, charged again by KIP and refunded; waiting for her confirmation */
  refund: { nim: string; receipt: Hex }
  /** one fund per funder: its recipients and how many were held */
  funds: { funder: string; code: string; name: string; recipients: string[]; held: number }[]
}

/** Where a student's wallet signs: a fund acknowledgement (EducationFund) and a NIK binding (EthereumDIDRegistry). */
export type SigningTarget = { chainId: number; fund: Hex; did: Hex }

export const GRADUATE = { program: KSA, nim: '2305110002', semester: SEMESTER }
export const REVISION = {
  program: KSB,
  semester: SEMESTER,
  nim: '2307120002',
  courseCode: 'SI2201',
  score: 71,
  reason: 'Koreksi nilai SI2201 mahasiswa 2307120002 setelah banding',
}
/** The demo's documents, deterministic so that the same bytes can be written out again on every start. */
export const DEMO_DOCUMENTS = {
  sk: {
    name: 'sk-yudisium-ksa-2305110002.pdf',
    bytes: () =>
      demoPdf('SK Yudisium Nomor 021/KSA/FIK/I/2026', [
        'Kampus Simulasi A - Fakultas Ilmu Komputer - S1 Informatika',
        'Menetapkan: Siti Rahmawati, NIM 2305110002, lulus pada semester Ganjil 2025/2026.',
        'Dokumen simulasi untuk demo ELISE.',
      ]),
  },
  evidence: {
    name: 'berita-acara-banding-si2201.pdf',
    bytes: () =>
      demoPdf('Berita Acara Banding Nilai SI2201', [
        'Kampus Simulasi B - S1 Sistem Informasi - Ganjil 2025/2026',
        'Mahasiswa 2307120002: nilai SI2201 dikoreksi menjadi 71 setelah banding.',
        'Dokumen simulasi untuk demo ELISE.',
      ]),
  },
} as const

/** disclosures [20242:IF1101, 20242:IF1102, 20251:IF2201, 20251:IF2202, 20251:IF2203] → reveal IF1102 and IF2202 */
const REVEALED = [1, 3]
const GRADE_COURSE = 'IF2201'

/** JSON call; `to` is a plain URL (no token) or an endpoint plus a path (fresh token). */
export async function call<T = unknown>(method: string, to: string | [Endpoint, string], body?: unknown): Promise<T> {
  const [url, token] = typeof to === 'string' ? [to, null] : [`${to[0].url}${to[1]}`, to[0].token()]
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    json = text
  }
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${typeof json === 'string' ? json : JSON.stringify(json)}`)
  return json as T
}

type Status = { status: string; alignedRoot: Hex }
export const statusOf = (campus: Endpoint, semester: number) => call<Status>('GET', [campus, `/status/${semester}`])

async function waitStatus(campus: Endpoint, semester: number, want: string, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const s = await statusOf(campus, semester)
    if (s.status === want) return s
    if (Date.now() > until) throw new Error(`status ${campus.url} semester ${semester} = ${s.status}, diharapkan ${want}`)
    await new Promise(r => setTimeout(r, 300))
  }
}

/** Campus report → PDDikti check → campus reveal → SELARAS. */
async function reportAndAttest(url: Services, campus: Endpoint, semester: number) {
  const rep = await call<{ root: Hex; count: number; recordCount: number }>('POST', [campus, '/reports'], { semester })
  await call('POST', [url.attester, '/process'])
  await call('POST', [campus, '/reveal'])
  await waitStatus(campus, semester, 'SELARAS')
  return rep
}

export async function seedStory(
  url: Services,
  holder: Hex,
  log: (line: string) => void,
  head: () => Promise<number>,
  signing: SigningTarget,
): Promise<DemoStory> {
  // first, so its timelock runs while the rest of the story is told
  const governance = await proposeGovernance(url, log)
  let rep = await reportAndAttest(url, url.campusA, PREVIOUS_SEMESTER)
  log(`KSA reports semester ${PREVIOUS_SEMESTER} (${rep.recordCount} records) → PDDikti checks via Neo Feeder → verified`)

  // the SK is notarized first (bound to Siti's yudisium), then the decision goes to SIAKAD through the campus with it
  const sk = await uploadDocument(
    url.campusA,
    { bytes: DEMO_DOCUMENTS.sk.bytes(), name: DEMO_DOCUMENTS.sk.name },
    { kind: 2, semester: GRADUATE.semester, nim: GRADUATE.nim },
  )
  const grad = await call<{ gpa: string }>('POST', [url.campusA, '/graduations'], {
    nim: GRADUATE.nim,
    semester: GRADUATE.semester,
    sk: sk.sha256,
  })
  const student = await call<{ name: string; grades: { semester: number; courseCode: string; courseName: string }[] }>(
    'GET',
    `${url.siakad}/students/${GRADUATE.nim}?program=${encodeURIComponent(KSA)}`,
  )
  log(
    `Graduation (yudisium) of ${student.name} (${GRADUATE.nim}) in SIAKAD KSA, GPA ${grad.gpa}; yudisium decree recorded in DocumentRegistry`,
  )
  rep = await reportAndAttest(url, url.campusA, SEMESTER)
  log(`KSA reports semester ${SEMESTER} (${rep.recordCount} records, incl. YUDISIUM) → PDDikti attests → verified`)

  const issued = await call<{ tokenId: number; package: DiplomaPackage }>('POST', [url.campusA, '/diplomas'], { nim: GRADUATE.nim, holder })
  log(`Diploma #${issued.tokenId} issued as an SBT to wallet ${holder}`)
  const anchored = await call<{ action: string; blockNumber: number }>('POST', [url.anchoring, '/anchor'])
  if (anchored.action !== 'anchored') throw new Error(`anchor tidak tercatat: ${JSON.stringify(anchored)}`)
  log(`Consortium block #${anchored.blockNumber} anchored to the public chain`)
  const identity = await seedIdentity(url, log, signing)

  rep = await reportAndAttest(url, url.campusB, SEMESTER)
  log(`KSB reports semester ${SEMESTER} (${rep.recordCount} records) → PDDikti attests → verified`)
  const ktm = await seedCards(url, log)
  await call('POST', `${url.siakad}/grades`, {
    program: REVISION.program,
    semester: REVISION.semester,
    nim: REVISION.nim,
    courseCode: REVISION.courseCode,
    score: REVISION.score,
  })
  const evidence = await uploadDocument(
    url.campusB,
    { bytes: DEMO_DOCUMENTS.evidence.bytes(), name: DEMO_DOCUMENTS.evidence.name },
    { kind: 1, semester: REVISION.semester, note: REVISION.reason },
  )
  await call('POST', [url.campusB, '/reports'], { semester: REVISION.semester, reason: REVISION.reason, evidence: evidence.sha256 })
  await waitStatus(url.campusB, REVISION.semester, 'SELISIH')
  log(
    `KSB revises the ${REVISION.courseCode} grade of ${REVISION.nim} with evidence recorded in DocumentRegistry → data differs until PDDikti rechecks`,
  )
  const objections = await seedObjections(url, log)

  const proof = await call<Parameters<typeof gradePackageFromProof>[0]>('GET', [
    url.campusA,
    `/proof?semester=${SEMESTER}&nim=${GRADUATE.nim}&course=${GRADE_COURSE}`,
  ])
  const courseName = student.grades.find(g => g.semester === SEMESTER && g.courseCode === GRADE_COURSE)?.courseName
  return {
    nim: GRADUATE.nim,
    name: student.name,
    holder,
    tokenId: issued.tokenId,
    anchoredBlock: anchored.blockNumber,
    diplomaFragment: encodeDiplomaPackage(selectDisclosures(issued.package, REVEALED)),
    gradeFragment: encodeGradePackage(gradePackageFromProof(proof, courseName)),
    gradeCourse: `${GRADE_COURSE}${courseName ? ` ${courseName}` : ''}`,
    revisedProgram: REVISION.program,
    revisedSemester: REVISION.semester,
    ktm,
    documents: {
      sk: { program: KSA, nim: GRADUATE.nim, sha256: sk.sha256, name: sk.name },
      evidence: { program: REVISION.program, semester: REVISION.semester, sha256: evidence.sha256, name: evidence.name },
    },
    objections,
    identity,
    payments: await seedPayments(url, log, signing),
    governance: await finishGovernance(url, log, governance),
    headAfterSeed: await head(),
  }
}

/**
 * Executed in the story: KTMs may stay valid longer (365 → 540 days), so a student on one semester's leave keeps a valid
 * card. Only widens what campuses may issue, so nothing else in the demo depends on when it runs.
 */
export const EXECUTED_PROPOSAL = {
  template: 'setCardMaxValidity',
  days: 540,
  reason:
    'Mahasiswa yang cuti satu semester tetap memegang KTM yang sah tanpa penerbitan ulang: batas masa berlaku KTM dinaikkan dari 365 menjadi 540 hari (simulasi).',
} as const

/**
 * Left in its timelock: a second partner bank (dev account #11, no service of its own) may record payments. Harmless when
 * it executes later; a key rotation of a demo campus would not be (the campus adapter holds only the old key, and a
 * rotation mid-round invalidates that campus's pending reveal, so KSB's re-check by PDDikti would fail).
 */
export const QUEUED_PROPOSAL = {
  template: 'grantBank',
  reason:
    'Bank mitra kedua (simulasi) bergabung untuk virtual account UKT mulai semester depan; kampus dan publik dapat menyanggah selama masa tunggu.',
} as const

type GovernanceState = {
  chainTime: number
  proposals: { id: number; state: string; eta: number | null; decoded: { summary: string } }[]
}

async function proposeGovernance(url: Services, log: (line: string) => void) {
  const p = await call<{ id: number }>('POST', [url.governance, '/proposals'], EXECUTED_PROPOSAL)
  log(`Kemdikti superadmin proposes #${p.id} (KTM validity 540 days) with a reason; reason hash on chain, waiting period running`)
  return p.id
}

async function finishGovernance(url: Services, log: (line: string) => void, id: number): Promise<GovernanceStory> {
  const state = () => call<GovernanceState>('GET', [url.governance, '/state'])
  let s = await state()
  const first = s.proposals.find(p => p.id === id)
  if (first?.state === 'QUEUED' && first.eta) {
    const wait = Math.max(0, first.eta - s.chainTime)
    log(`waiting for proposal #${id}'s waiting period to end (~${wait} s)`)
  }
  const until = Date.now() + 300_000
  while (s.proposals.find(p => p.id === id)?.state !== 'READY') {
    if (Date.now() > until) throw new Error(`usulan #${id} tidak siap dijalankan: ${JSON.stringify(s.proposals)}`)
    await new Promise(r => setTimeout(r, 1000))
    s = await state()
  }
  await call('POST', [url.governance, `/proposals/${id}/execute`])
  const executed = s.proposals.find(p => p.id === id)
  log(`Proposal #${id} executed after the waiting period: ${executed?.decoded.summary}`)

  const q = await call<{ id: number }>('POST', [url.governance, '/proposals'], {
    ...QUEUED_PROPOSAL,
    account: addr(devKey(SECOND_BANK_INDEX)),
  })
  s = await state()
  const queued = s.proposals.find(p => p.id === q.id)
  log(`Proposal #${q.id} (${queued?.decoded.summary}) in its waiting period; visible on /transparansi`)
  return {
    executed: { id, summary: executed?.decoded.summary ?? '', reason: EXECUTED_PROPOSAL.reason },
    queued: { id: q.id, summary: queued?.decoded.summary ?? '', reason: QUEUED_PROPOSAL.reason, eta: queued?.eta ?? null },
  }
}

type Objection = { id: number; state: string; outcome: string | null }

/** The student's wallet signs FileObjection (the campus prepares the message), the campus relays it. */
async function fileObjection(url: Services, o: { program: string; nim: string; semester: number; course: string; text: string }) {
  const wallet = privateKeyToAccount(studentKey(o.nim, 'objection'))
  const student = url.campusStudent(o.program, o.nim)
  const filing = { semester: o.semester, course: o.course, text: o.text, wallet: wallet.address }
  const d = await call<{
    domain: { chainId: number; verifyingContract: Hex }
    message: { student: Hex; programId: Hex; semesterId: number; kind: number; subject: Hex; evidenceHash: Hex; nonce: string }
    statementSalt: Hex
  }>('POST', [student, '/objections/draft'], filing)
  const signature = await wallet.signTypedData({
    domain: objectionDomain(d.domain.chainId, d.domain.verifyingContract),
    types: FILE_OBJECTION_TYPES,
    primaryType: 'FileObjection',
    message: { ...d.message, nonce: BigInt(d.message.nonce) },
  })
  return call<Objection>('POST', [student, '/objections'], { ...filing, statementSalt: d.statementSalt, nonce: d.message.nonce, signature })
}

/**
 * Grade objections: Dimas objects to his Jaringan Komputer grade and waits for KSA; Bagus's objection to SI2201 is the
 * appeal behind KSB's revision, answered and resolved as accepted by KSB with its own key.
 */
export async function seedObjections(url: Services, log: (line: string) => void): Promise<ObjectionStory> {
  const open = { program: KSA, nim: '2305110003', semester: SEMESTER, course: 'IF2203' }
  const filed = await fileObjection(url, {
    ...open,
    text: 'Nilai UAS Jaringan Komputer saya 78, tetapi yang masuk SIAKAD 58. Mohon lembar jawaban saya diperiksa ulang.',
  })
  if (filed.state !== 'FILED') throw new Error(`keberatan Dimas: ${JSON.stringify(filed)}`)
  log(`Dimas (${open.nim}) files a grade objection on ${open.course} with his wallet (#${filed.id}, FILED), awaiting KSA`)

  const appeal = { program: KSB, nim: REVISION.nim, semester: REVISION.semester, course: REVISION.courseCode }
  const bagus = await fileObjection(url, {
    ...appeal,
    text: 'Nilai tugas besar Analisis Proses Bisnis kelompok saya belum dihitung. Mohon nilai akhir saya dihitung ulang.',
  })
  await call('POST', [url.campusB, `/objections/${bagus.id}/respond`], {
    text: 'Dosen pengampu memeriksa ulang nilai tugas besar kelompok Anda; hasilnya kami kabarkan dalam satu minggu.',
  })
  const done = await call<Objection>('POST', [url.campusB, `/objections/${bagus.id}/resolve`], {
    outcome: 'DITERIMA',
    text: `Nilai tugas besar sudah dihitung. Skor akhir ${REVISION.courseCode} direvisi menjadi ${REVISION.score} dan semester dilaporkan ulang ke PDDikti.`,
  })
  if (done.state !== 'RESOLVED') throw new Error(`keberatan Bagus: ${JSON.stringify(done)}`)
  log(`Bagus's objection (${appeal.nim}) on ${appeal.course} (#${bagus.id}) answered and ACCEPTED by KSB: the basis of the revision above`)
  return {
    open: { id: filed.id, ...open },
    resolved: { id: bagus.id, ...appeal, outcome: 'DITERIMA' },
  }
}

/** Siti binds her NIK to her DID: her DID key (from dev account #16) signs, the identity relayer checks Dukcapil and relays. */
export const BOUND_STUDENT = { program: KSA, nim: '2305110002', name: 'Siti Rahmawati' } as const

export async function seedIdentity(url: Services, log: (line: string) => void, signing: SigningTarget): Promise<IdentityStory> {
  const resident = DEMO_RESIDENTS.find(r => r.name === BOUND_STUDENT.name)
  if (!resident) throw new Error(`penduduk simulasi ${BOUND_STUDENT.name} tidak ada`)
  const wallet = privateKeyToAccount(studentKey(BOUND_STUDENT.nim, 'did'))
  const student = url.identity.student(BOUND_STUDENT.nim, BOUND_STUDENT.program)
  const { nonce } = await call<{ nonce: string }>('GET', [student, `/did/${wallet.address}`])
  // the salt stays with the student; the seeder forgets it (her browser has no package for this binding)
  const salt = `0x${randomBytes(32).toString('hex')}` as Hex
  const signature = await wallet.signTypedData({
    domain: didDomain(signing.chainId, signing.did),
    types: SET_ATTRIBUTE_TYPES,
    primaryType: 'SetAttribute',
    message: {
      identity: wallet.address,
      name: NIK_ATTRIBUTE,
      value: nikCommitment(resident.nik, salt),
      validity: BigInt(NIK_VALIDITY_SEC),
      nonce: BigInt(nonce),
    },
  })
  const bound = await call<{ state: string; did: string }>('POST', [student, '/bindings'], {
    identity: wallet.address,
    nik: resident.nik,
    name: resident.name,
    birthDate: resident.birthDate,
    salt,
    signature,
  })
  if (bound.state !== 'active') throw new Error(`pengikatan NIK Siti: ${JSON.stringify(bound)}`)
  log(`${resident.name} binds their NIK to ${bound.did}: Dukcapil match, signed by their wallet, only a NIK commitment on chain`)
  return { nim: BOUND_STUDENT.nim, name: resident.name, did: bound.did }
}

/** KTMs go to the enrolled (aktif) students; Ahmad and Siti have graduated. Bagus then leaves and his card is revoked. */
export const KTM_HOLDERS = [
  { program: KSA, nim: '2305110003' },
  { program: KSB, nim: '2307120001' },
  { program: KSB, nim: '2307120002' },
] as const
export const LEAVER = { program: KSB, nim: '2307120002', reason: 'Mengundurkan diri (surat 017/KSB/X/2025)' }

type IssuedCard = { cardId: number; nim: string; name: string; package: CardHolderPackage }

/** KTMs from SIAKAD + the wallet each student registered, backed by the agreed 20251 reports of KSA and KSB. */
export async function seedCards(url: Services, log: (line: string) => void): Promise<CardStory> {
  const campus = (program: string) => (program === KSA ? url.campusA : url.campusB)
  const issued: IssuedCard[] = []
  for (const h of KTM_HOLDERS) {
    const holder = walletOf(h.nim, 'card')
    issued.push(await call<IssuedCard>('POST', [campus(h.program), '/cards'], { nim: h.nim, holder }))
  }
  log(`Digital KTMs issued to ${issued.map(c => `${c.name} (#${c.cardId})`).join(', ')} from the verified ${SEMESTER} report`)

  await call('POST', `${url.siakad}/students/${LEAVER.nim}/status`, { program: LEAVER.program, status: 'keluar' })
  const leaver = issued.find(c => c.nim === LEAVER.nim) as IssuedCard
  await call('POST', [campus(LEAVER.program), `/cards/${leaver.cardId}/revoke`], { reason: LEAVER.reason })
  log(`${leaver.name} withdraws: SIAKAD status left, KTM #${leaver.cardId} revoked with a reason (hash on chain)`)

  const active = issued[0] as IssuedCard
  const share = (c: IssuedCard) => encodeCardPackage(shareCard(c.package, DEFAULT_REVEALED))
  return {
    issued: issued.map((c, i) => ({ nim: c.nim, name: c.name, program: KTM_HOLDERS[i]?.program ?? '', cardId: c.cardId })),
    active: { nim: active.nim, name: active.name, cardId: active.cardId, fragment: share(active) },
    revoked: { nim: leaver.nim, name: leaver.name, cardId: leaver.cardId, reason: LEAVER.reason, fragment: share(leaver) },
  }
}

/** Official tariffs 2025/2026 per fee type and golongan (0 = not tiered), published by each campus with its own key. */
export const TARIFFS: Record<string, { feeType: string; golongan: number; amount: number }[]> = {
  [KSA]: [
    { feeType: 'UKT', golongan: 1, amount: 2_400_000 },
    { feeType: 'UKT', golongan: 2, amount: 3_600_000 },
    { feeType: 'UKT', golongan: 3, amount: 4_800_000 },
    { feeType: 'WISUDA', golongan: 0, amount: 750_000 },
  ],
  [KSB]: [
    { feeType: 'UKT', golongan: 1, amount: 2_800_000 },
    { feeType: 'UKT', golongan: 2, amount: 4_200_000 },
    { feeType: 'UKT', golongan: 3, amount: 6_200_000 },
    { feeType: 'SPI_IPI', golongan: 0, amount: 5_000_000 },
  ],
}
const tariff = (program: string, feeType: string, golongan: number) =>
  TARIFFS[program]?.find(t => t.feeType === feeType && t.golongan === golongan)?.amount
export const ALLOWANCE = 950_000
/** Where the story sends something of `context` for a demo student: the address the portal registered for it. */
const walletOf = (nim: string, context: WalletContext) => addr(studentKey(nim, context))

type BankSettlement = Omit<PaymentRecord, 'programId' | 'paidAt'> & { program: string; at: number; golongan: number | null }
const receiptOf = (s: BankSettlement) => receiptHash({ ...s, programId: programIdOf(s.program), paidAt: s.at })
/** The payer's kwitansi of a bank settlement: the fields and the bank's ref, as they go into the receipt hash. */
const kwitansiOf = (s: BankSettlement) =>
  encodeKwitansi({
    t: 'kwitansi',
    v: 1,
    kind: 'pembayaran',
    payment: {
      program: s.program,
      nim: s.nim,
      semester: s.semester,
      payer: s.payer,
      feeType: s.feeType,
      amount: s.amount,
      paidAt: s.at,
      ref: s.ref,
    },
  })
type Batch = { id: number; items: { nim: string; result: string; onChain: string | null; receipt: Hex | null }[] }

/**
 * Payments and funds that make the audit worth reading: UKT and wisuda booked by both sides, one UKT the bank settled
 * and KSA never booked, two funders paying out from the agreed report (KIP Kuliah for Siti, a provincial scholarship
 * for Dimas, who has already acknowledged with his wallet), and Siti's UKT charged twice (by herself, then by KIP
 * Kuliah) with her own payment refunded. Siti's refund confirmation and KIP acknowledgement are left for her to sign.
 */
export async function seedPayments(url: Services, log: (line: string) => void, signing: SigningTarget): Promise<PaymentStory> {
  const academicYear = Math.floor(SEMESTER / 10)
  for (const [campus, program] of [
    [url.campusA, KSA],
    [url.campusB, KSB],
  ] as const)
    for (const t of TARIFFS[program] ?? []) await call('POST', [campus, '/fees'], { academicYear, ...t })
  log(`KSA and KSB publish ${academicYear}/${academicYear + 1} fees in FeeSchedule: UKT bands 1–3, graduation (KSA), SPI/IPI (KSB)`)

  const settled: BankSettlement[] = []
  const pay = async (program: string, nim: string, feeType: string, golongan: number) => {
    const s = await call<BankSettlement>('POST', `${url.bank}/va/payments`, {
      program,
      nim,
      semester: SEMESTER,
      golongan,
      feeType,
      amount: tariff(program, feeType, golongan),
    })
    settled.push(s)
    return receiptOf(s)
  }
  const sync = () => call('POST', [url.gateway, '/sync'])
  const book = (campus: Endpoint, receipt: Hex) => call('POST', [campus, `/payments/${receipt}/book`])

  const putri = await pay(KSB, '2307120001', 'UKT', 1)
  const siti = await pay(KSA, GRADUATE.nim, 'UKT', 3)
  const wisuda = await pay(KSA, GRADUATE.nim, 'WISUDA', 0)
  const ahmad = await pay(KSA, '2305110001', 'UKT', 3)
  await sync() // bank-gateway settles in PaymentLedger and tells each campus; booking is left to campus staff
  for (const [campus, receipt] of [
    [url.campusB, putri],
    [url.campusA, siti],
    [url.campusA, wisuda],
  ] as const)
    await book(campus, receipt)
  log('UKT of Putri and Siti and Siti’s graduation fee paid by virtual account, recorded by the bank and booked by the campus (COCOK)')
  log('Ahmad’s UKT (2305110001) recorded by the bank but never booked by KSA → shows in the audit as hidden')

  // two funders, each with its own key and service, each paying from the agreed report
  const plans = [
    {
      funder: 'PUSLAPDIK',
      code: 'KIP-KULIAH-2025',
      name: 'KIP Kuliah 2025',
      students: [
        { nim: GRADUATE.nim, wallet: walletOf(GRADUATE.nim, 'fund'), golongan: 3, allowance: ALLOWANCE },
        { nim: REVISION.nim, wallet: walletOf(REVISION.nim, 'fund'), golongan: 1, allowance: ALLOWANCE },
        { nim: '2399999999', golongan: 1, allowance: ALLOWANCE },
      ],
    },
    {
      funder: 'PEMPROV',
      code: 'BEASISWA-PEMPROV-2025',
      name: 'Beasiswa Pemprov 2025',
      students: [{ nim: '2305110003', wallet: walletOf('2305110003', 'fund'), golongan: 2, allowance: 1_200_000 }],
    },
  ]
  const funds: PaymentStory['funds'] = []
  const fundIds: Record<string, Hex> = {}
  for (const plan of plans) {
    const svc = url.funds[plan.funder]
    if (!svc) throw new Error(`layanan dana ${plan.funder} tidak berjalan`)
    const fund = await call<{ fund_id: Hex }>('POST', [svc.funder, '/funds'], { code: plan.code, name: plan.name })
    fundIds[plan.funder] = fund.fund_id
    let batch = await call<Batch>('POST', [svc.funder, '/batches'], { fundId: fund.fund_id, semester: SEMESTER, students: plan.students })
    await call('POST', [svc.funder, `/batches/${batch.id}/authorize`])
    await call('POST', [svc.funder, `/batches/${batch.id}/disburse`])
    await sync() // the fund's UKT receipt lands in PaymentLedger, then EducationFund.settle
    batch = await call<Batch>('GET', [svc.funder, `/batches/${batch.id}`])
    const paid = batch.items.filter(i => i.result === 'LULUS')
    for (const i of paid) {
      if (i.onChain !== 'SETTLED' || !i.receipt) throw new Error(`pencairan ${plan.name} ${i.nim} tidak SETTLED: ${JSON.stringify(i)}`)
      await book(url.campusA, i.receipt)
    }
    funds.push({
      funder: plan.funder,
      code: plan.code,
      name: plan.name,
      recipients: paid.map(i => i.nim),
      held: batch.items.length - paid.length,
    })
  }
  log(
    'KIP Kuliah 2025 (Puslapdik): Siti passes (KSA report verified) and is paid; 2 held (KSB data differs, fictitious NIM). Awaiting Siti’s confirmation',
  )

  // an application window students apply to themselves in the portal; the campus verifies, Puslapdik decides
  const puslapdik = url.funds.PUSLAPDIK
  if (puslapdik && fundIds.PUSLAPDIK) {
    await call('POST', [puslapdik.funder, '/windows'], {
      fundId: fundIds.PUSLAPDIK,
      semester: SEMESTER,
      title: 'KIP Kuliah 2025 jalur pengajuan mandiri',
      criteria:
        'Mahasiswa aktif dari keluarga kurang mampu yang belum menerima KIP Kuliah. Lampirkan surat keterangan tidak mampu bila ada.',
      allowance: 950_000,
      golongan: 3,
    })
    log('Puslapdik opens a KIP Kuliah 2025 application window: active students apply themselves in the portal')
  }

  // Dimas confirms the provincial scholarship with his scholarship key (from dev account #18): the amount that arrived
  const pemprov = url.funds.PEMPROV
  if (pemprov) {
    const dimas = '2305110003'
    const student = pemprov.student(dimas, KSA)
    const [d] = await call<{ fundId: Hex; semester: number; nimHash: Hex; amount: number; salt: Hex }[]>('GET', [student, '/disbursements'])
    if (!d) throw new Error('pencairan Beasiswa Pemprov Dimas tidak ditemukan')
    const receivedHash = amountCommitment(d.amount, d.salt)
    const signature = await privateKeyToAccount(studentKey(dimas, 'fund')).signTypedData({
      domain: fundDomain(signing.chainId, signing.fund),
      types: ACKNOWLEDGE_TYPES,
      primaryType: 'Acknowledge',
      message: { fundId: d.fundId, semesterId: d.semester, nimHash: d.nimHash, receivedHash },
    })
    const ack = await call<{ state: string }>('POST', [student, `/disbursements/${d.fundId}/${d.semester}/${dimas}/acknowledge`], {
      receivedHash,
      signature,
    })
    if (ack.state !== 'ACKNOWLEDGED') throw new Error(`konfirmasi Dimas: ${JSON.stringify(ack)}`)
    log(
      'Beasiswa Pemprov 2025 (provincial government): Dimas passes, is paid by the bank, and signs for it with his digital wallet → received in full',
    )
  }

  const refund = await call<{ onChain: string }>('POST', [url.gatewayCampusA, '/refunds'], {
    receipt: siti,
    recipient: walletOf(GRADUATE.nim, 'payment'),
  })
  if (refund.onChain !== 'REFUND_RECORDED') throw new Error(`refund Siti tidak tercatat: ${JSON.stringify(refund)}`)
  log('Siti’s UKT paid twice (herself and KIP Kuliah) → BAYAR_GANDA → her own payment refunded, awaiting Siti’s confirmation')

  return {
    matched: 5,
    hidden: {
      nim: '2305110001',
      receipt: ahmad,
      kwitansiFragment: kwitansiOf(settled.find(x => receiptOf(x) === ahmad) as BankSettlement),
    },
    refund: { nim: GRADUATE.nim, receipt: siti },
    funds,
  }
}
