// Simulated read-only demo dataset for Vercel deployments without live backend services or blockchain nodes.
// Activated ONLY when config().demo === true AND the corresponding backend service / chain env var is unset.
// Every write action honestly returns 503 instead of faking a blockchain transaction.
import { type GovernanceReport, programIdOf, reasonHash } from '@elise/chain'
import {
  type CardDisclosure,
  type CourseDisclosure,
  cardClaims,
  DIPLOMA_PROOF_PURPOSE,
  DIPLOMA_PROOF_TYPE,
  DIPLOMA_VC_CONTEXT,
  DIPLOMA_VC_TYPE,
  didOf,
  disclosureDigest,
} from '@elise/credentials'
import { LULUS, YUDISIUM } from '@elise/hashing'
import type { Hex } from 'viem'
import type { AccessEntry } from './access-log.ts'
import type { ObjectionCounts, ProgramSemester } from './chain.ts'
import { config, type FundService } from './config.ts'
import type { CampusDocument, RevisionSummary } from './documents.ts'
import type { GovernanceView } from './governance.ts'
import type { Binding, DidView, IdentityStats } from './identity.ts'
import type { ObjectionView } from './objections.ts'
import type { PortalUser } from './permissions.ts'
import type { Photo } from './photos.ts'
import type { Application, ApplicationWindow } from './scholarships.ts'
import type {
  Attestation,
  AuditRow,
  Batch,
  BatchSummary,
  CampusStatus,
  CardDetail,
  CardSummary,
  DiplomaDetail,
  DiplomaSummary,
  Fund,
  LedgerRow,
  PendingChanges,
  QueueItem,
  ReceiptDetail,
  RefundView,
  ReportRow,
  Result,
  SemesterGrades,
  Settlement,
  SiakadStudentRow,
  StatementLine,
  StudentDisbursement,
  StudentRecord,
  Tariff,
} from './services.ts'
import type { ApiKey, ApiRequest } from './verify-api.ts'

export const KSA = 'KSA/S1-INFORMATIKA'
export const KSB = 'KSB/S1-SISTEM-INFORMASI'

export const DEMO_PROGRAMS = [
  { program: KSA, campus: 'Kampus Simulasi A', prodi: 'S1 Informatika', fakultas: 'Fakultas Ilmu Komputer', title: 'S.Kom.' },
  { program: KSB, campus: 'Kampus Simulasi B', prodi: 'S1 Sistem Informasi', fakultas: 'Fakultas Ilmu Komputer', title: 'S.Kom.' },
] as const

export const DEMO_FUNDERS: FundService[] = [
  { code: 'PUSLAPDIK', name: 'Puslapdik Kemdikti (Simulasi)', agency: 'PUSLAPDIK', url: '', secret: 'x'.repeat(32) },
  { code: 'PEMPROV', name: 'Dinas Pendidikan Provinsi (Simulasi)', agency: 'PEMPROV', url: '', secret: 'x'.repeat(32) },
]

export const demoCampusInfo = (program: string | null | undefined) => DEMO_PROGRAMS.find(p => p.program === program) ?? null

/** True when portal runs in demo mode without live backend services configured. */
export const demoSimActive = () => {
  const c = config()
  return c.demo && c.campuses.length === 0
}

export const demoCampusSim = (program: string | null | undefined) => {
  const c = config()
  return c.demo && !c.campuses.some(x => x.program === program)
}

export const demoGatewaySim = () => config().demo && config().bankGateway === null
export const demoBankSim = () => config().demo && config().bankUrl === null
export const demoAttesterSim = () => config().demo && config().attester === null
export const demoFundsSim = () => config().demo && config().funds.length === 0
export const demoIdentitySim = () => config().demo && config().identity === null
export const demoGovernanceSim = () => config().demo && config().governance === null && config().chain === null
export const demoChainSim = () => config().demo && config().chain === null
export const demoVerifyApiSim = () => config().demo && config().verifyApi === null

export const readOnlyDemoError = <T = never>(): Result<T> => ({
  ok: false,
  status: 503,
  error: 'Mode simulasi demo (baca-saja): aksi tulis membutuhkan backend service & blockchain ELISE.',
})

// ---- deterministic placeholder identifiers ----
const h32 = (n: number): Hex => `0x${n.toString(16).padStart(64, '0')}`
const addr = (n: number): Hex => `0x${n.toString(16).padStart(40, '0')}`
const NOW_SEC = Math.floor(Date.now() / 1000)
const DAY = 86_400
const ISO = (daysAgo: number) => new Date((NOW_SEC - daysAgo * DAY) * 1000).toISOString()

const KIP_FUND_ID = h32(0xa101)
const PEMPROV_FUND_ID = h32(0xb202)
const ZERO32 = h32(0)

// ---- students & grades ----
const STUDENTS: Record<string, SiakadStudentRow[]> = {
  [KSA]: [
    {
      nim: '2305110001',
      name: 'Ahmad Fauzi',
      program: KSA,
      email: 'ahmad.fauzi@ksa.example.id',
      prodi: 'S1 Informatika',
      fakultas: 'Fakultas Ilmu Komputer',
      jenjang: 'S1',
      angkatan: '2023',
      status: 'aktif',
    },
    {
      nim: '2305110002',
      name: 'Siti Rahmawati',
      program: KSA,
      email: 'siti.rahmawati@ksa.example.id',
      prodi: 'S1 Informatika',
      fakultas: 'Fakultas Ilmu Komputer',
      jenjang: 'S1',
      angkatan: '2021',
      status: 'lulus',
    },
    {
      nim: '2305110003',
      name: 'Dimas Pratama',
      program: KSA,
      email: 'dimas.pratama@ksa.example.id',
      prodi: 'S1 Informatika',
      fakultas: 'Fakultas Ilmu Komputer',
      jenjang: 'S1',
      angkatan: '2023',
      status: 'aktif',
    },
  ],
  [KSB]: [
    {
      nim: '2307120001',
      name: 'Putri Lestari',
      program: KSB,
      email: 'putri.lestari@ksb.example.id',
      prodi: 'S1 Sistem Informasi',
      fakultas: 'Fakultas Ilmu Komputer',
      jenjang: 'S1',
      angkatan: '2023',
      status: 'aktif',
    },
    {
      nim: '2307120002',
      name: 'Bagus Saputra',
      program: KSB,
      email: 'bagus.saputra@ksb.example.id',
      prodi: 'S1 Sistem Informasi',
      fakultas: 'Fakultas Ilmu Komputer',
      jenjang: 'S1',
      angkatan: '2023',
      status: 'keluar',
    },
  ],
}

const GRADES_BY_PROGRAM: Record<string, Record<number, SemesterGrades>> = {
  [KSA]: {
    20242: {
      program: KSA,
      semester: 20242,
      grades: [
        {
          nim: '2305110001',
          name: 'Ahmad Fauzi',
          courseCode: 'IF2101',
          courseName: 'Struktur Data',
          credits: 3,
          letter: 'A-',
          score: '82.50',
          version: 1,
        },
        {
          nim: '2305110001',
          name: 'Ahmad Fauzi',
          courseCode: 'IF2102',
          courseName: 'Basis Data',
          credits: 3,
          letter: 'B+',
          score: '77.00',
          version: 1,
        },
        {
          nim: '2305110002',
          name: 'Siti Rahmawati',
          courseCode: 'IF4101',
          courseName: 'Skripsi',
          credits: 6,
          letter: 'A',
          score: '92.00',
          version: 1,
        },
        {
          nim: '2305110002',
          name: 'Siti Rahmawati',
          courseCode: 'IF3204',
          courseName: 'Keamanan Informasi',
          credits: 3,
          letter: 'A',
          score: '88.50',
          version: 1,
        },
        {
          nim: '2305110003',
          name: 'Dimas Pratama',
          courseCode: 'IF2101',
          courseName: 'Struktur Data',
          credits: 3,
          letter: 'A',
          score: '86.00',
          version: 1,
        },
        {
          nim: '2305110003',
          name: 'Dimas Pratama',
          courseCode: 'IF2102',
          courseName: 'Basis Data',
          credits: 3,
          letter: 'B+',
          score: '78.25',
          version: 1,
        },
      ],
      graduations: [{ nim: '2305110002', semester: 20242, gpa: '3.84' }],
    },
    20251: {
      program: KSA,
      semester: 20251,
      grades: [
        {
          nim: '2305110001',
          name: 'Ahmad Fauzi',
          courseCode: 'IF2201',
          courseName: 'Algoritma & Pemrograman',
          credits: 3,
          letter: 'A',
          score: '87.00',
          version: 1,
        },
        {
          nim: '2305110001',
          name: 'Ahmad Fauzi',
          courseCode: 'IF2202',
          courseName: 'Jaringan Komputer',
          credits: 3,
          letter: 'B+',
          score: '76.50',
          version: 1,
        },
        {
          nim: '2305110003',
          name: 'Dimas Pratama',
          courseCode: 'IF2203',
          courseName: 'Rekayasa Perangkat Lunak',
          credits: 3,
          letter: 'B',
          score: '71.00',
          version: 1,
        },
        {
          nim: '2305110003',
          name: 'Dimas Pratama',
          courseCode: 'IF2201',
          courseName: 'Algoritma & Pemrograman',
          credits: 3,
          letter: 'A-',
          score: '83.00',
          version: 1,
        },
      ],
      graduations: [],
    },
  },
  [KSB]: {
    20242: {
      program: KSB,
      semester: 20242,
      grades: [
        {
          nim: '2307120001',
          name: 'Putri Lestari',
          courseCode: 'SI2101',
          courseName: 'Analisis Proses Bisnis',
          credits: 3,
          letter: 'A',
          score: '89.00',
          version: 1,
        },
        {
          nim: '2307120002',
          name: 'Bagus Saputra',
          courseCode: 'SI2101',
          courseName: 'Analisis Proses Bisnis',
          credits: 3,
          letter: 'B',
          score: '72.00',
          version: 1,
        },
      ],
      graduations: [],
    },
    20251: {
      program: KSB,
      semester: 20251,
      grades: [
        {
          nim: '2307120001',
          name: 'Putri Lestari',
          courseCode: 'SI2201',
          courseName: 'Manajemen Proyek TI',
          credits: 3,
          letter: 'A-',
          score: '84.00',
          version: 1,
        },
        {
          nim: '2307120002',
          name: 'Bagus Saputra',
          courseCode: 'SI2201',
          courseName: 'Manajemen Proyek TI',
          credits: 3,
          letter: 'B+',
          score: '78.00',
          version: 2,
        },
      ],
      graduations: [],
    },
  },
}

const RECEIPT_AHMAD = h32(0x5001)
const RECEIPT_SITI_1 = h32(0x5002)
const RECEIPT_SITI_2 = h32(0x5003)
const RECEIPT_SITI_WISUDA = h32(0x5004)
const RECEIPT_DIMAS = h32(0x5005)
const REFUND_SITI = h32(0x6001)

const SITI_WALLET = '0x2546BcD3c84621e976D8185a91A922aE77ECEc30'
const DIMAS_WALLET = '0xdD2FD4581271e230360230F9337D5c0430Bf44C0'
const PUTRI_WALLET = '0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199'
const BAGUS_WALLET = '0x09DB0a93B389bEF724429898f539AEB7ac2Dd55f'

// ---- campus status & reports ----
export function demoCampusStatus(program: string, semester: number): CampusStatus {
  const isDiff = program === KSB && semester === 20251
  const root = h32(program === KSA ? semester + 100 : semester + 200)
  const altRoot = h32(semester + 999)
  return {
    program,
    semester,
    status: isDiff ? 'SELISIH' : 'SELARAS',
    countDiff: isDiff ? 1 : 0,
    alignedRoot: isDiff ? ZERO32 : root,
    round: {
      issuerSeal: h32(11),
      authoritySeal: h32(12),
      openedAt: NOW_SEC - 5 * DAY,
      issuerRevealed: true,
      authorityRevealed: !isDiff,
    },
    history: {
      issuer: [
        { root, count: program === KSA ? 6 : 2, timestamp: NOW_SEC - 10 * DAY, reasonHash: reasonHash('Laporan awal semester (simulasi)') },
        ...(isDiff
          ? [
              {
                root: altRoot,
                count: 2,
                timestamp: NOW_SEC - 2 * DAY,
                reasonHash: reasonHash('Revisi nilai SI2201 pasca banding Bagus (simulasi)'),
              },
            ]
          : []),
      ],
      authority: [{ root, count: program === KSA ? 6 : 2, timestamp: NOW_SEC - 9 * DAY, reasonHash: ZERO32 }],
    },
  }
}

export function demoReports(program: string, semester: number): ReportRow[] {
  const isDiff = program === KSB && semester === 20251
  return [
    {
      id: 1,
      semester,
      root: h32(program === KSA ? semester + 100 : semester + 200),
      count: program === KSA ? 6 : 2,
      recordCount: program === KSA ? 6 : 2,
      reason: 'Laporan awal semester (simulasi)',
      feeder_id: 1,
      state: 'revealed',
      commit_tx: h32(0x101),
      reveal_tx: h32(0x102),
      error: null,
      created_at: ISO(10),
    },
    ...(isDiff
      ? [
          {
            id: 2,
            semester,
            root: h32(semester + 999),
            count: 2,
            recordCount: 2,
            reason: 'Revisi nilai SI2201 pasca banding Bagus Saputra diterima (simulasi)',
            feeder_id: 2,
            state: 'committed' as const,
            commit_tx: h32(0x103),
            reveal_tx: null,
            error: null,
            created_at: ISO(2),
          },
        ]
      : []),
  ]
}

export function demoPendingChanges(program: string, semester: number): PendingChanges {
  const isDiff = program === KSB && semester === 20251
  return {
    program,
    semester,
    reported: true,
    changes: isDiff
      ? [
          {
            nim: '2307120002',
            name: 'Bagus Saputra',
            courseCode: 'SI2201',
            courseName: 'Manajemen Proyek TI',
            before: { letter: 'C+', score: '68.00' },
            after: { letter: 'B+', score: '78.00' },
          },
        ]
      : [],
  }
}

export const demoGrades = (program: string, semester: number): SemesterGrades =>
  GRADES_BY_PROGRAM[program]?.[semester] ?? { program, semester, grades: [], graduations: [] }

export const demoSiakadStudents = (program: string): SiakadStudentRow[] => STUDENTS[program] ?? []

export function demoStudentRecord(program: string, nim: string): StudentRecord {
  const student = (STUDENTS[program] ?? []).find(s => s.nim === nim)
  const grades = Object.entries(GRADES_BY_PROGRAM[program] ?? {}).flatMap(([sem, g]) =>
    g.grades
      .filter(x => x.nim === nim)
      .map(x => ({
        semester: Number(sem),
        courseCode: x.courseCode,
        courseName: x.courseName,
        credits: x.credits,
        letter: x.letter,
        score: x.score,
        version: x.version,
      })),
  )
  const grad = Object.values(GRADES_BY_PROGRAM[program] ?? {})
    .flatMap(g => g.graduations)
    .find(x => x.nim === nim)
  return {
    nim,
    name: student?.name ?? nim,
    program,
    grades,
    graduation: grad ? { semester: grad.semester, gpa: grad.gpa } : null,
  }
}

// ---- diplomas & KTMs ----
export function demoDiplomas(user: PortalUser): DiplomaSummary[] {
  if (user.program !== KSA) return []
  const all: DiplomaSummary[] = [
    {
      tokenId: 1,
      nim: '2305110002',
      name: 'Siti Rahmawati',
      holder: SITI_WALLET,
      semester: 20242,
      mintTx: h32(0xd001),
      revoked: null,
      createdAt: ISO(20),
    },
  ]
  return user.role === 'mahasiswa' ? all.filter(d => d.nim === user.nim) : all
}

const DEMO_SIG: Hex = `0x${'11'.repeat(65)}`
const salt16 = (n: number): Hex => `0x${n.toString(16).padStart(32, '0')}`
const DEMO_PHOTO_SVG =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="#dbeafe"/><circle cx="300" cy="290" r="120" fill="#60a5fa"/><path d="M120 720c20-165 110-250 180-250s160 85 180 250z" fill="#3b82f6"/></svg>',
  )

export function demoDiplomaDetail(user: PortalUser, tokenId: number): Result<DiplomaDetail> {
  if (user.program !== KSA || tokenId !== 1) return { ok: false, status: 404, error: 'Ijazah simulasi tidak ditemukan' }
  if (user.role === 'mahasiswa' && user.nim !== '2305110002')
    return { ok: false, status: 403, error: 'Anda hanya dapat membuka ijazah Anda sendiri' }
  const programId = programIdOf(KSA)
  const issuer = addr(0xca01)
  const issuedAt = ISO(20)
  const gradRoot = h32(20242 + 100)
  const nimHash = h32(0x2305110002)
  const disclosures: CourseDisclosure[] = [
    {
      salt: h32(0xaa01),
      semesterId: 20242,
      title: 'Skripsi',
      record: { nimHash, courseCode: 'IF4101', credits: 6, letterGrade: 'A', scoreX100: 9200, version: 1 },
      proof: [],
    },
    {
      salt: h32(0xaa02),
      semesterId: 20242,
      title: 'Keamanan Informasi',
      record: { nimHash, courseCode: 'IF3204', credits: 3, letterGrade: 'A', scoreX100: 8850, version: 1 },
      proof: [],
    },
  ]
  const courseDigests = disclosures.map(disclosureDigest)
  return {
    ok: true,
    data: {
      tokenId: 1,
      nim: '2305110002',
      holder: SITI_WALLET,
      semester: 20242,
      mintTx: h32(0xd001),
      revoked: null,
      package: {
        v: 2,
        tokenId: 1,
        vc: {
          '@context': [...DIPLOMA_VC_CONTEXT],
          type: [...DIPLOMA_VC_TYPE],
          id: 'urn:elise:diploma:sim:1',
          issuer: { id: didOf(issuer), name: 'Kampus Simulasi A' },
          validFrom: issuedAt,
          credentialSubject: {
            id: didOf(SITI_WALLET),
            name: 'Siti Rahmawati',
            achieved: {
              title: 'Sarjana Komputer (S1 Informatika)',
              awardingBody: 'Kampus Simulasi A',
              semesterId: 20242,
              credits: 144,
              gpa: '3.84',
              courseCount: disclosures.length,
              courseDigests,
            },
            elise: {
              programId,
              semesterId: 20242,
              sourceRoot: gradRoot,
              subject: nimHash,
              sources: [{ semesterId: 20242, root: gradRoot, nimHash }],
            },
          },
          proof: {
            type: DIPLOMA_PROOF_TYPE,
            created: issuedAt,
            verificationMethod: `${didOf(issuer)}#controller`,
            proofPurpose: DIPLOMA_PROOF_PURPOSE,
            proofValue: DEMO_SIG,
          },
        },
        disclosures,
        graduation: {
          record: { nimHash, courseCode: YUDISIUM, credits: 144, letterGrade: LULUS, scoreX100: 384, version: 1 },
          proof: [],
        },
      },
    },
  }
}

export function demoCards(user: PortalUser): CardSummary[] {
  const all: (CardSummary & { program: string })[] = [
    {
      program: KSA,
      cardId: 1,
      nim: '2305110003',
      name: 'Dimas Pratama',
      holder: DIMAS_WALLET,
      status: 'aktif',
      semester: 20251,
      validUntil: NOW_SEC + 150 * DAY,
      state: 'AKTIF',
      revoked: null,
      replacedBy: null,
      issueTx: h32(0xc001),
      createdAt: ISO(30),
    },
    {
      program: KSB,
      cardId: 2,
      nim: '2307120001',
      name: 'Putri Lestari',
      holder: PUTRI_WALLET,
      status: 'aktif',
      semester: 20251,
      validUntil: NOW_SEC + 150 * DAY,
      state: 'AKTIF',
      revoked: null,
      replacedBy: null,
      issueTx: h32(0xc002),
      createdAt: ISO(28),
    },
    {
      program: KSB,
      cardId: 3,
      nim: '2307120002',
      name: 'Bagus Saputra',
      holder: BAGUS_WALLET,
      status: 'aktif',
      semester: 20251,
      validUntil: NOW_SEC + 120 * DAY,
      state: 'DICABUT',
      revoked: { reason: 'Mengundurkan diri dari program studi (simulasi)', tx: h32(0xc003) },
      replacedBy: null,
      issueTx: h32(0xc004),
      createdAt: ISO(40),
    },
  ]
  return all
    .filter(c => c.program === user.program && (user.role !== 'mahasiswa' || c.nim === user.nim))
    .map(({ program: _p, ...rest }) => rest)
}

export function demoCardDetail(user: PortalUser, cardId: number): Result<CardDetail> {
  const card = demoCards(user).find(c => c.cardId === cardId)
  if (!card) return { ok: false, status: 404, error: 'KTM simulasi tidak ditemukan' }
  const program = user.program ?? KSA
  const student = (STUDENTS[program] ?? []).find(s => s.nim === card.nim)
  const issuerName = program === KSB ? 'Kampus Simulasi B' : 'Kampus Simulasi A'
  const disclosures: CardDisclosure[] = [
    { field: 'nama', salt: salt16(cardId * 10 + 1), value: student?.name ?? card.name },
    { field: 'nim', salt: salt16(cardId * 10 + 2), value: card.nim },
    { field: 'email', salt: salt16(cardId * 10 + 3), value: student?.email ?? '' },
    { field: 'prodi', salt: salt16(cardId * 10 + 4), value: student?.prodi ?? 'S1 Informatika' },
    { field: 'fakultas', salt: salt16(cardId * 10 + 5), value: student?.fakultas ?? 'Fakultas Ilmu Komputer' },
    { field: 'jenjang', salt: salt16(cardId * 10 + 6), value: student?.jenjang ?? 'S1' },
    { field: 'angkatan', salt: salt16(cardId * 10 + 7), value: student?.angkatan ?? '2023' },
    { field: 'foto', salt: salt16(cardId * 10 + 8), value: h32(0xf000 + card.cardId) },
  ]
  const claims = cardClaims({
    programId: programIdOf(program),
    issuer: program === KSB ? addr(0xca02) : addr(0xca01),
    issuerName,
    holder: card.holder,
    status: card.status,
    disclosures,
  })
  return {
    ok: true,
    data: {
      ...card,
      photo: DEMO_PHOTO_SVG,
      package: {
        cardId: card.cardId,
        claims,
        signature: DEMO_SIG,
        disclosures,
      },
    },
  }
}

// ---- documents & photos ----
export function demoDocuments(program: string): CampusDocument[] {
  if (program === KSB) {
    return [
      {
        sha256: h32(0x7002),
        kind: 1,
        name: 'bukti-revisi-SI2201-bagus.pdf',
        mime: 'application/pdf',
        size: 142_300,
        note: 'Berita acara banding nilai SI2201 (simulasi)',
        context: 'revisi',
        ref: '20251',
        semester: 20251,
        nim: '2307120002',
        reportId: 2,
        uploadedBy: 'admin.ksb',
        state: 'recorded',
        recordTx: h32(0x7102),
        error: null,
        revoked: null,
        createdAt: ISO(2),
        onChain: 'RECORDED',
        recordedAt: NOW_SEC - 2 * DAY,
      },
    ]
  }
  return [
    {
      sha256: h32(0x7001),
      kind: 2,
      name: 'sk-yudisium-20242-siti.pdf',
      mime: 'application/pdf',
      size: 284_120,
      note: 'SK Yudisium Genap 2024/2025 — Siti Rahmawati (simulasi)',
      context: 'yudisium',
      ref: '2305110002',
      semester: 20242,
      nim: '2305110002',
      reportId: 1,
      uploadedBy: 'admin.ksa',
      state: 'recorded',
      recordTx: h32(0x7101),
      error: null,
      revoked: null,
      createdAt: ISO(21),
      onChain: 'RECORDED',
      recordedAt: NOW_SEC - 21 * DAY,
    },
  ]
}

export const demoRevisionSummaries = (): { program: string; result: Result<RevisionSummary> }[] => [
  {
    program: KSA,
    result: {
      ok: true,
      data: { program: KSA, revisions: 0, changedGrades: 0, revisionsWithoutEvidence: 0, changedWithoutEvidence: 0 },
    },
  },
  {
    program: KSB,
    result: {
      ok: true,
      data: { program: KSB, revisions: 1, changedGrades: 1, revisionsWithoutEvidence: 0, changedWithoutEvidence: 0 },
    },
  },
]

export const demoPhotos = (user: PortalUser): Photo[] => {
  if (user.program !== KSA) return []
  const list: Photo[] = [
    {
      id: 1,
      nim: '2305110003',
      sha256: h32(0x9001),
      mime: 'image/jpeg',
      size: 64_200,
      width: 600,
      height: 800,
      state: 'pending',
      reason: null,
      uploadedBy: '2305110003',
      decidedBy: null,
      decidedAt: null,
      createdAt: ISO(1),
    },
  ]
  return user.role === 'mahasiswa' ? list.filter(p => p.nim === user.nim) : list
}

// ---- objections ----
export function demoObjections(user: PortalUser): ObjectionView[] {
  const all: (ObjectionView & { program: string })[] = [
    {
      program: KSA,
      id: 1,
      nim: '2305110003',
      semester: 20251,
      courseCode: 'IF2203',
      courseName: 'Rekayasa Perangkat Lunak',
      kind: 1,
      state: 'FILED',
      overdue: false,
      student: DIMAS_WALLET,
      subject: h32(0x2203),
      evidenceHash: h32(0x8801),
      text: 'Mohon tinjauan ulang komponen nilai UTS mata kuliah IF2203 karena skor praktikum belum terhitung (simulasi).',
      document: null,
      statementOk: true,
      outcome: null,
      filedAt: NOW_SEC - 3 * DAY,
      updatedAt: NOW_SEC - 3 * DAY,
      fileTx: h32(0x8901),
      trail: [
        {
          state: 'FILED',
          by: DIMAS_WALLET,
          actor: 'mahasiswa',
          at: NOW_SEC - 3 * DAY,
          dataHash: h32(0x8801),
          text: 'Keberatan diajukan oleh mahasiswa (simulasi).',
          outcome: null,
          tx: h32(0x8901),
        },
      ],
    },
    {
      program: KSB,
      id: 2,
      nim: '2307120002',
      semester: 20251,
      courseCode: 'SI2201',
      courseName: 'Manajemen Proyek TI',
      kind: 1,
      state: 'RESOLVED',
      overdue: false,
      student: BAGUS_WALLET,
      subject: h32(0x2201),
      evidenceHash: h32(0x8802),
      text: 'Perbedaan rekap nilai tugas kelompok SI2201 dengan rubrik dosen (simulasi).',
      document: h32(0x7002),
      statementOk: true,
      outcome: 'DITERIMA',
      filedAt: NOW_SEC - 8 * DAY,
      updatedAt: NOW_SEC - 2 * DAY,
      fileTx: h32(0x8902),
      trail: [
        {
          state: 'FILED',
          by: BAGUS_WALLET,
          actor: 'mahasiswa',
          at: NOW_SEC - 8 * DAY,
          dataHash: h32(0x8802),
          text: 'Keberatan diajukan (simulasi).',
          outcome: null,
          tx: h32(0x8902),
        },
        {
          state: 'RESOLVED',
          by: addr(0xca02),
          actor: 'kampus',
          at: NOW_SEC - 2 * DAY,
          dataHash: h32(0x8803),
          text: 'Diterima dan direvisi dari C+ menjadi B+ (simulasi).',
          outcome: 'DITERIMA',
          tx: h32(0x8903),
        },
      ],
    },
  ]
  return all
    .filter(o => o.program === user.program && (user.role !== 'mahasiswa' || o.nim === user.nim))
    .map(({ program: _p, ...rest }) => rest)
}

export const demoObjectionCounts = (programs: string[]): ObjectionCounts[] =>
  programs.map(program => ({
    program,
    total: 1,
    open: program === KSA ? 1 : 0,
    overdue: 0,
    escalated: 0,
    resolved: program === KSB ? 1 : 0,
  }))

// ---- payments, tariffs, settlements, refunds, audit ----
export function demoLedger(user: PortalUser, nim?: string): LedgerRow[] {
  const all: (LedgerRow & { program: string })[] = [
    {
      program: KSA,
      receipt: RECEIPT_AHMAD,
      feeType: 'UKT',
      bankAt: NOW_SEC - 14 * DAY,
      campusAt: 0,
      state: 'TIDAK DICATAT KAMPUS',
      record: {
        nim: '2305110001',
        semester: 20251,
        payer: 'MAHASISWA',
        amount: 4_500_000,
        paidAt: NOW_SEC - 14 * DAY,
        golongan: 3,
        bookState: 'received',
      },
      refund: null,
      doubleCharged: false,
    },
    {
      program: KSA,
      receipt: RECEIPT_SITI_1,
      feeType: 'UKT',
      bankAt: NOW_SEC - 25 * DAY,
      campusAt: NOW_SEC - 24 * DAY,
      state: 'COCOK',
      record: {
        nim: '2305110002',
        semester: 20242,
        payer: 'MAHASISWA',
        amount: 4_500_000,
        paidAt: NOW_SEC - 25 * DAY,
        golongan: 3,
        bookState: 'booked',
      },
      refund: null,
      doubleCharged: false,
    },
    {
      program: KSA,
      receipt: RECEIPT_SITI_2,
      feeType: 'UKT',
      bankAt: NOW_SEC - 25 * DAY + 300,
      campusAt: NOW_SEC - 24 * DAY,
      state: 'COCOK',
      record: {
        nim: '2305110002',
        semester: 20242,
        payer: 'MAHASISWA',
        amount: 4_500_000,
        paidAt: NOW_SEC - 25 * DAY + 300,
        golongan: 3,
        bookState: 'booked',
      },
      refund: { state: 'REFUND_RECORDED', refundReceipt: REFUND_SITI },
      doubleCharged: true,
    },
    {
      program: KSA,
      receipt: RECEIPT_SITI_WISUDA,
      feeType: 'WISUDA',
      bankAt: NOW_SEC - 22 * DAY,
      campusAt: NOW_SEC - 21 * DAY,
      state: 'COCOK',
      record: {
        nim: '2305110002',
        semester: 20242,
        payer: 'MAHASISWA',
        amount: 1_250_000,
        paidAt: NOW_SEC - 22 * DAY,
        golongan: 0,
        bookState: 'booked',
      },
      refund: null,
      doubleCharged: false,
    },
    {
      program: KSA,
      receipt: RECEIPT_DIMAS,
      feeType: 'UKT',
      bankAt: NOW_SEC - 12 * DAY,
      campusAt: NOW_SEC - 11 * DAY,
      state: 'COCOK',
      record: {
        nim: '2305110003',
        semester: 20251,
        payer: 'MAHASISWA',
        amount: 3_500_000,
        paidAt: NOW_SEC - 12 * DAY,
        golongan: 2,
        bookState: 'booked',
      },
      refund: null,
      doubleCharged: false,
    },
  ]
  const filterNim = user.role === 'mahasiswa' ? user.nim : nim
  return all.filter(r => r.program === user.program && (!filterNim || r.record?.nim === filterNim)).map(({ program: _p, ...rest }) => rest)
}

export const demoFees = (): Tariff[] => [
  {
    academicYear: 2025,
    feeType: 'UKT',
    golongan: 2,
    current: { amount: 3_500_000, effectiveFrom: NOW_SEC - 90 * DAY },
    versions: [
      {
        amount: 3_500_000,
        effectiveFrom: NOW_SEC - 90 * DAY,
        publishedAt: NOW_SEC - 90 * DAY,
        publisher: addr(0xca01),
        reasonHash: reasonHash('Tarif resmi UKT Gol. 2 TA 2025/2026 (simulasi)'),
        reason: 'Tarif resmi UKT Gol. 2 TA 2025/2026 (simulasi)',
      },
    ],
  },
  {
    academicYear: 2025,
    feeType: 'UKT',
    golongan: 3,
    current: { amount: 4_500_000, effectiveFrom: NOW_SEC - 90 * DAY },
    versions: [
      {
        amount: 4_500_000,
        effectiveFrom: NOW_SEC - 90 * DAY,
        publishedAt: NOW_SEC - 90 * DAY,
        publisher: addr(0xca01),
        reasonHash: reasonHash('Tarif resmi UKT Gol. 3 TA 2025/2026 (simulasi)'),
        reason: 'Tarif resmi UKT Gol. 3 TA 2025/2026 (simulasi)',
      },
    ],
  },
  {
    academicYear: 2025,
    feeType: 'WISUDA',
    golongan: 0,
    current: { amount: 1_250_000, effectiveFrom: NOW_SEC - 90 * DAY },
    versions: [
      {
        amount: 1_250_000,
        effectiveFrom: NOW_SEC - 90 * DAY,
        publishedAt: NOW_SEC - 90 * DAY,
        publisher: addr(0xca01),
        reasonHash: reasonHash('Biaya wisuda TA 2025/2026 (simulasi)'),
        reason: 'Biaya wisuda TA 2025/2026 (simulasi)',
      },
    ],
  },
]

export function demoSettlements(user: PortalUser): Settlement[] {
  const all: Settlement[] = [
    {
      bank_id: 1,
      kind: 'PAYMENT',
      program: KSA,
      nim: '2305110001',
      semester: 20251,
      payer: 'MAHASISWA',
      fee_type: 'UKT',
      golongan: 3,
      amount: 4_500_000,
      at: NOW_SEC - 14 * DAY,
      refund_of: null,
      receipt: RECEIPT_AHMAD,
      state: 'settled',
      tx: h32(0x5101),
      error: null,
      campus_state: 'pending',
      fund_state: null,
      memo: null,
      flags: [],
    },
    {
      bank_id: 2,
      kind: 'PAYMENT',
      program: KSA,
      nim: '2305110002',
      semester: 20242,
      payer: 'MAHASISWA',
      fee_type: 'UKT',
      golongan: 3,
      amount: 4_500_000,
      at: NOW_SEC - 25 * DAY,
      refund_of: null,
      receipt: RECEIPT_SITI_1,
      state: 'settled',
      tx: h32(0x5102),
      error: null,
      campus_state: 'notified',
      fund_state: null,
      memo: null,
      flags: [],
    },
    {
      bank_id: 3,
      kind: 'PAYMENT',
      program: KSA,
      nim: '2305110002',
      semester: 20242,
      payer: 'MAHASISWA',
      fee_type: 'UKT',
      golongan: 3,
      amount: 4_500_000,
      at: NOW_SEC - 25 * DAY + 300,
      refund_of: null,
      receipt: RECEIPT_SITI_2,
      state: 'settled',
      tx: h32(0x5103),
      error: null,
      campus_state: 'notified',
      fund_state: null,
      memo: null,
      flags: [{ kind: 'BAYAR_GANDA', detail: {} }],
    },
    {
      bank_id: 4,
      kind: 'PAYMENT',
      program: KSA,
      nim: '2305110003',
      semester: 20251,
      payer: 'MAHASISWA',
      fee_type: 'UKT',
      golongan: 2,
      amount: 3_500_000,
      at: NOW_SEC - 12 * DAY,
      refund_of: null,
      receipt: RECEIPT_DIMAS,
      state: 'settled',
      tx: h32(0x5105),
      error: null,
      campus_state: 'notified',
      fund_state: null,
      memo: null,
      flags: [],
    },
  ]
  if (user.role === 'mahasiswa') return all.filter(s => s.nim === user.nim)
  if (user.role === 'admin' || user.role === 'dosen') return all.filter(s => s.program === user.program)
  return all
}

export function demoRefunds(user: PortalUser): RefundView[] {
  const r: RefundView = {
    receipt: RECEIPT_SITI_2,
    program: KSA,
    refundReceipt: REFUND_SITI,
    recipient: SITI_WALLET,
    amount: 4_500_000,
    amountHash: h32(0x6101),
    state: 'recorded',
    error: null,
    onChain: 'REFUND_RECORDED',
    nim: '2305110002',
    semester: 20242,
    requestedAmount: 4_500_000,
    requestedAt: ISO(5),
  }
  if (user.role === 'mahasiswa') return user.nim === '2305110002' ? [r] : []
  if (user.role === 'admin' || user.role === 'dosen') return user.program === KSA ? [r] : []
  return [r]
}

export function demoReceipt(receipt: string): Result<ReceiptDetail> {
  const row = [
    {
      receipt: RECEIPT_AHMAD,
      nim: '2305110001',
      semester: 20251,
      feeType: 'UKT' as const,
      amount: 4_500_000,
      campusAt: 0,
      paidAt: NOW_SEC - 14 * DAY,
    },
    {
      receipt: RECEIPT_SITI_1,
      nim: '2305110002',
      semester: 20242,
      feeType: 'UKT' as const,
      amount: 4_500_000,
      campusAt: NOW_SEC - 24 * DAY,
      paidAt: NOW_SEC - 25 * DAY,
    },
    {
      receipt: RECEIPT_SITI_2,
      nim: '2305110002',
      semester: 20242,
      feeType: 'UKT' as const,
      amount: 4_500_000,
      campusAt: NOW_SEC - 24 * DAY,
      paidAt: NOW_SEC - 25 * DAY + 300,
    },
    {
      receipt: RECEIPT_SITI_WISUDA,
      nim: '2305110002',
      semester: 20242,
      feeType: 'WISUDA' as const,
      amount: 1_250_000,
      campusAt: NOW_SEC - 21 * DAY,
      paidAt: NOW_SEC - 22 * DAY,
    },
    {
      receipt: RECEIPT_DIMAS,
      nim: '2305110003',
      semester: 20251,
      feeType: 'UKT' as const,
      amount: 3_500_000,
      campusAt: NOW_SEC - 11 * DAY,
      paidAt: NOW_SEC - 12 * DAY,
    },
  ].find(x => x.receipt.toLowerCase() === receipt.toLowerCase())
  if (!row) return { ok: false, status: 404, error: 'Kwitansi simulasi tidak ditemukan' }
  return {
    ok: true,
    data: {
      receipt: row.receipt,
      program: KSA,
      nim: row.nim,
      nimMasked: `${row.nim.slice(0, 4)}****${row.nim.slice(-2)}`,
      semester: row.semester,
      payer: 'MAHASISWA',
      feeType: row.feeType,
      golongan: row.feeType === 'WISUDA' ? 0 : 3,
      amount: row.amount,
      paidAt: row.paidAt,
      ref: `SIM-${row.nim.slice(-4)}-${row.semester}`,
      fundId: null,
      chain: { bankAt: row.paidAt, campusAt: row.campusAt, feeType: row.feeType },
      flags: row.receipt === RECEIPT_SITI_2 ? [{ kind: 'BAYAR_GANDA', detail: {} }] : [],
      refund:
        row.receipt === RECEIPT_SITI_2
          ? {
              refundReceipt: REFUND_SITI,
              recipient: SITI_WALLET,
              amount: 4_500_000,
              at: NOW_SEC - 5 * DAY,
              ref: 'REF-SIM-001',
              salt: null,
              state: 'REFUND_RECORDED',
            }
          : null,
      redacted: false,
    },
  }
}

export const demoAudit = (): AuditRow[] => [
  {
    program: KSA,
    receipt: RECEIPT_AHMAD,
    feeType: 'UKT',
    bankAt: NOW_SEC - 14 * DAY,
    campusAt: 0,
    state: 'TIDAK DICATAT KAMPUS',
    nim: '2305110001',
    nimMasked: '2305****01',
    semester: 20251,
    payer: 'MAHASISWA',
    amount: 4_500_000,
    paidAt: NOW_SEC - 14 * DAY,
    kip: false,
    fundId: null,
    flags: [],
    refund: null,
    doubleCharged: false,
    clean: false,
  },
  {
    program: KSA,
    receipt: RECEIPT_SITI_2,
    feeType: 'UKT',
    bankAt: NOW_SEC - 25 * DAY + 300,
    campusAt: NOW_SEC - 24 * DAY,
    state: 'COCOK',
    nim: '2305110002',
    nimMasked: '2305****02',
    semester: 20242,
    payer: 'MAHASISWA',
    amount: 4_500_000,
    paidAt: NOW_SEC - 25 * DAY + 300,
    kip: false,
    fundId: null,
    flags: [{ kind: 'BAYAR_GANDA', detail: {} }],
    refund: { state: 'REFUND_RECORDED', amount: 4_500_000, requestedAt: ISO(5) },
    doubleCharged: true,
    clean: false,
  },
  {
    program: KSA,
    receipt: RECEIPT_DIMAS,
    feeType: 'UKT',
    bankAt: NOW_SEC - 12 * DAY,
    campusAt: NOW_SEC - 11 * DAY,
    state: 'COCOK',
    nim: null,
    nimMasked: '2305****03',
    semester: 20251,
    payer: null,
    amount: 3_500_000,
    paidAt: NOW_SEC - 12 * DAY,
    kip: false,
    fundId: null,
    flags: [],
    refund: null,
    doubleCharged: false,
    clean: true,
  },
]

export const demoStatement = (nim: string): StatementLine[] => {
  if (nim === '2305110002')
    return [{ id: 1, settlementId: 101, kind: 'TRANSFER', booked: 4_200_000, credited: 4_200_000, at: NOW_SEC - 7 * DAY }]
  if (nim === '2305110003')
    return [{ id: 2, settlementId: 102, kind: 'TRANSFER', booked: 3_000_000, credited: 3_000_000, at: NOW_SEC - 6 * DAY }]
  return []
}

// ---- funds & scholarships ----
export function demoFunds(funderCode: string): Fund[] {
  return funderCode === 'PEMPROV'
    ? [
        {
          fund_id: PEMPROV_FUND_ID,
          code: 'BEASISWA-PEMPROV',
          name: 'Beasiswa Pemprov 2025 (Simulasi)',
          state: 'created',
          error: null,
          created_at: ISO(60),
        },
      ]
    : [{ fund_id: KIP_FUND_ID, code: 'KIP-KULIAH', name: 'KIP Kuliah 2025 (Simulasi)', state: 'created', error: null, created_at: ISO(60) }]
}

export function demoBatches(funderCode: string): BatchSummary[] {
  const isPemprov = funderCode === 'PEMPROV'
  return [
    {
      id: isPemprov ? 2 : 1,
      fundId: isPemprov ? PEMPROV_FUND_ID : KIP_FUND_ID,
      fundCode: isPemprov ? 'BEASISWA-PEMPROV' : 'KIP-KULIAH',
      fundName: isPemprov ? 'Beasiswa Pemprov 2025 (Simulasi)' : 'KIP Kuliah 2025 (Simulasi)',
      semester: 20251,
      createdAt: ISO(10),
      counts: { total: 1, eligible: 1, held: 0, authorized: 1, paid: 1, cancelled: 0, failed: 0 },
    },
  ]
}

export function demoBatchDetail(funderCode: string, id: number): Batch {
  const isPemprov = funderCode === 'PEMPROV'
  return {
    id,
    fundId: isPemprov ? PEMPROV_FUND_ID : KIP_FUND_ID,
    semester: 20251,
    createdAt: ISO(10),
    items: [
      {
        id: 1,
        nim: isPemprov ? '2305110003' : '2305110002',
        program: KSA,
        result: 'LULUS',
        reason: 'Memenuhi syarat penerima (simulasi)',
        wallet: isPemprov ? DIMAS_WALLET : SITI_WALLET,
        golongan: isPemprov ? 2 : 3,
        allowance: isPemprov ? 3_000_000 : 4_200_000,
        state: 'paid',
        onChain: isPemprov ? 'ACKNOWLEDGED' : 'SETTLED',
        acknowledgement: isPemprov ? 'ACKNOWLEDGED' : 'PENDING',
        ackDueAt: NOW_SEC + 7 * DAY,
        receipt: h32(isPemprov ? 0xb502 : 0xb501),
        cancelReason: null,
        error: null,
      },
    ],
  }
}

export function demoDisbursements(funderCode: string, user: PortalUser): StudentDisbursement[] {
  const all: StudentDisbursement[] =
    funderCode === 'PEMPROV'
      ? [
          {
            fundId: PEMPROV_FUND_ID,
            fundCode: 'BEASISWA-PEMPROV',
            fundName: 'Beasiswa Pemprov 2025 (Simulasi)',
            semester: 20251,
            nim: '2305110003',
            program: KSA,
            nimHash: h32(0x2305110003),
            wallet: DIMAS_WALLET,
            amount: 3_000_000,
            salt: h32(0x9902),
            amountHash: h32(0x9912),
            state: 'ACKNOWLEDGED',
            acknowledgement: 'ACKNOWLEDGED',
            ackDueAt: NOW_SEC + 7 * DAY,
            settledAt: NOW_SEC - 6 * DAY,
            acknowledgedAt: NOW_SEC - 5 * DAY,
            receipt: h32(0xb502),
            transferSettlementId: 102,
            cancelReason: null,
          },
        ]
      : [
          {
            fundId: KIP_FUND_ID,
            fundCode: 'KIP-KULIAH',
            fundName: 'KIP Kuliah 2025 (Simulasi)',
            semester: 20251,
            nim: '2305110002',
            program: KSA,
            nimHash: h32(0x2305110002),
            wallet: SITI_WALLET,
            amount: 4_200_000,
            salt: h32(0x9901),
            amountHash: h32(0x9911),
            state: 'SETTLED',
            acknowledgement: 'PENDING',
            ackDueAt: NOW_SEC + 7 * DAY,
            settledAt: NOW_SEC - 7 * DAY,
            acknowledgedAt: null,
            receipt: h32(0xb501),
            transferSettlementId: 101,
            cancelReason: null,
          },
        ]
  return user.role === 'mahasiswa' ? all.filter(d => d.nim === user.nim) : all
}

export function demoWindows(funderCode: string): ApplicationWindow[] {
  if (funderCode === 'PEMPROV') return []
  return [
    {
      id: 1,
      fundId: KIP_FUND_ID,
      fundCode: 'KIP-KULIAH',
      fundName: 'KIP Kuliah 2025 (Simulasi)',
      semester: 20251,
      title: 'KIP Kuliah 2025 — Jalur Pengajuan Mandiri (Simulasi)',
      criteria: 'Mahasiswa aktif dengan IPK minimal 3.00 dan melampirkan surat keterangan penghasilan orang tua.',
      allowance: 4_200_000,
      golongan: 3,
      closesAt: NOW_SEC + 30 * DAY,
      open: true,
      state: 'open',
      batchId: 1,
      createdAt: ISO(15),
      counts: { DIAJUKAN: 1, DIVERIFIKASI_KAMPUS: 0, DISETUJUI: 0, DITOLAK: 0 },
    },
  ]
}

export function demoApplications(funderCode: string, user: PortalUser): Application[] {
  if (funderCode === 'PEMPROV') return []
  const all: Application[] = [
    {
      id: 1,
      windowId: 1,
      fundId: KIP_FUND_ID,
      fundCode: 'KIP-KULIAH',
      fundName: 'KIP Kuliah 2025 (Simulasi)',
      semester: 20251,
      windowTitle: 'KIP Kuliah 2025 — Jalur Pengajuan Mandiri (Simulasi)',
      nim: '2305110003',
      program: KSA,
      statement: 'Saya membutuhkan bantuan biaya pendidikan untuk semester Ganjil 2025/2026 (simulasi).',
      document: null,
      status: 'DIAJUKAN',
      campus: null,
      decision: null,
      rejection: null,
      batchId: null,
      itemId: null,
      onChain: null,
      error: null,
      createdAt: ISO(3),
      updatedAt: ISO(3),
    },
  ]
  if (user.role === 'mahasiswa') return all.filter(a => a.nim === user.nim)
  if (user.role === 'admin' || user.role === 'dosen') return all.filter(a => a.program === user.program)
  return all
}

// ---- PDDikti attester ----
export const demoQueue = (): QueueItem[] => [
  {
    feederId: 2,
    program: KSB,
    semester: 20251,
    count: 2,
    submittedAt: ISO(2),
    registered: true,
    step: 'attest',
    status: 'SELISIH',
  },
  {
    feederId: 1,
    program: KSA,
    semester: 20251,
    count: 4,
    submittedAt: ISO(10),
    registered: true,
    step: 'done',
    status: 'SELARAS',
  },
]

export const demoAttestations = (): Attestation[] => [
  {
    id: 1,
    feeder_id: 1,
    program: KSA,
    semester: 20251,
    root: h32(20251 + 100),
    count: 4,
    reason: 'Pemeriksaan awal semester (simulasi)',
    state: 'revealed',
    attest_tx: h32(0xa201),
    reveal_tx: h32(0xa202),
    error: null,
    created_at: ISO(9),
  },
]

// ---- identity relayer ----
export function demoDidView(address: string): DidView {
  const identity = (address || SITI_WALLET) as Hex
  return {
    did: `did:ethr:${identity}`,
    identity,
    owner: identity,
    nonce: '1',
    chainId: 902026,
    registry: addr(0xd1d0),
    relayer: addr(0x0e1a),
    nik: {
      name: 'elise/nik-commitment',
      label: 'NIK terverifikasi Dukcapil (simulasi)',
      value: h32(0x11c0),
      validTo: NOW_SEC + 365 * DAY,
      active: true,
      relayed: true,
      txHash: h32(0x11c1),
      blockNumber: 120,
    },
    attributes: [],
    document: { '@context': 'https://www.w3.org/ns/did/v1', id: `did:ethr:${identity}` },
  }
}

export function demoBindings(user: PortalUser): Binding[] {
  const identity = (user.wallet ?? SITI_WALLET) as Hex
  return [
    {
      program: user.program ?? KSA,
      identity,
      did: `did:ethr:${identity}`,
      commitment: h32(0x11c0),
      state: 'active',
      setTx: h32(0x11c1),
      revokeTx: null,
      createdAt: ISO(30),
      updatedAt: ISO(30),
    },
  ]
}

export const demoIdentityStats = (): IdentityStats => [
  { program: KSA, active: 3, revoked: 0 },
  { program: KSB, active: 1, revoked: 1 },
]

// ---- verify-api (employer API keys & student access logs) ----
export const demoApiKeys = (): ApiKey[] => [
  {
    id: 'hr-demo-1',
    label: 'PT Data Nusantara (Simulasi)',
    createdAt: ISO(20),
    createdBy: 'superadmin',
    revokedAt: null,
    lastUsedAt: ISO(1),
    usage: { requests: 14, packages: 18, limited: 0 },
    checks: 18,
    flags: { count: 0, latest: null },
  },
  {
    id: 'hr-demo-2',
    label: 'PT Contoh Logistik (Simulasi)',
    createdAt: ISO(12),
    createdBy: 'superadmin',
    revokedAt: null,
    lastUsedAt: ISO(4),
    usage: { requests: 3, packages: 3, limited: 0 },
    checks: 3,
    flags: { count: 0, latest: null },
  },
]

export const demoApiRequests = (): ApiRequest[] => [
  {
    id: 1,
    keyId: 'hr-demo-1',
    at: ISO(1),
    endpoint: '/v1/verify',
    packages: 1,
    status: 200,
    outcomes: ['VALID'],
    ms: 112,
  },
  {
    id: 2,
    keyId: 'hr-demo-2',
    at: ISO(4),
    endpoint: '/v1/verify',
    packages: 1,
    status: 200,
    outcomes: ['VALID'],
    ms: 98,
  },
]

export function demoAccessEntries(user: PortalUser): AccessEntry[] {
  if (user.nim === '2305110002') {
    return [
      {
        id: 1,
        credential: { kind: 'ijazah', id: 1 },
        at: ISO(1),
        endpoint: '/v1/verify',
        organisation: 'PT Data Nusantara (Simulasi)',
        purpose: 'Hiring: Junior Data Analyst',
        disclosed: ['name', 'degree', 'institution', 'graduationSemester', 'gpa'],
        result: { valid: true, outcome: 'VALID', status: { code: 'VALID', label: 'Asli dan berlaku', en: 'Valid' } },
        holderConfirmed: true,
        flag: null,
      },
      {
        id: 2,
        credential: { kind: 'ijazah', id: 1 },
        at: ISO(4),
        endpoint: '/v1/verify',
        organisation: 'PT Contoh Logistik (Simulasi)',
        purpose: null,
        disclosed: ['name', 'degree', 'institution'],
        result: { valid: true, outcome: 'VALID', status: { code: 'VALID', label: 'Asli dan berlaku', en: 'Valid' } },
        holderConfirmed: null,
        flag: null,
      },
    ]
  }
  if (user.nim === '2305110003') {
    return [
      {
        id: 3,
        credential: { kind: 'ktm', id: 1 },
        at: ISO(2),
        endpoint: '/v1/verify',
        organisation: 'PT Data Nusantara (Simulasi)',
        purpose: 'Magang: Verifikasi status aktif',
        disclosed: ['name', 'studentStatus', 'program'],
        result: { valid: true, outcome: 'VALID', status: { code: 'VALID', label: 'KTM aktif', en: 'Active student card' } },
        holderConfirmed: null,
        flag: null,
      },
    ]
  }
  return []
}

// ---- chain status grid ----
export function demoStatusGrid(programs: string[], semesters: number[]): ({ ok: true } & ProgramSemester)[] {
  const list = programs.length ? programs : [KSA, KSB]
  return list.flatMap(program =>
    semesters.map(semester => {
      const isDiff = program === KSB && semester === 20251
      return {
        ok: true as const,
        program,
        semester,
        status: isDiff ? ('SELISIH' as const) : ('SELARAS' as const),
        countDiff: isDiff ? 1 : 0,
        aligned: !isDiff,
        reports: isDiff ? 2 : 1,
        checks: 1,
        openRound: isDiff,
        lastAt: NOW_SEC - (isDiff ? 2 : 9) * DAY,
      }
    }),
  )
}

// ---- governance ----
export function demoGovernanceView(): GovernanceView {
  const r0 = 'Menetapkan masa berlaku maksimum KTM digital menjadi 540 hari (simulasi).'
  const r1 = 'Mengizinkan bank mitra kedua mencatat pembayaran (simulasi).'
  const superadminAddr = addr(0x5a01)
  const councilAddr = addr(0xc000)
  const report = {
    blockNumber: 1280,
    proposals: [
      {
        id: 0,
        target: addr(0xcad0),
        data: '0x' as Hex,
        descriptionHash: reasonHash(r0),
        proposer: superadminAddr,
        state: 'EXECUTED' as const,
        eta: null,
        approvals: { gov: 1, campus: 0 },
        approvers: [superadminAddr],
        decoded: {
          contract: 'StudentCardRegistry',
          fn: 'setMaxValidity',
          template: 'setCardMaxValidity' as const,
          programId: null,
          program: null,
          args: [{ name: 'masa berlaku maksimum', kind: 'duration', value: '540' }],
          summary: 'Masa berlaku maksimum KTM 540 hari',
        },
        steps: [
          { kind: 'proposed' as const, at: NOW_SEC - 12 * DAY, tx: h32(0xe001), by: superadminAddr, eta: null },
          { kind: 'executed' as const, at: NOW_SEC - 11 * DAY, tx: h32(0xe002), by: superadminAddr, eta: null },
        ],
        proposedAt: NOW_SEC - 12 * DAY,
        queuedAt: NOW_SEC - 12 * DAY,
        executedAt: NOW_SEC - 11 * DAY,
        cancelledAt: null,
        reason: { text: r0, matches: true },
      },
      {
        id: 1,
        target: addr(0x9a70),
        data: '0x' as Hex,
        descriptionHash: reasonHash(r1),
        proposer: superadminAddr,
        state: 'QUEUED' as const,
        eta: NOW_SEC + 1800,
        approvals: { gov: 1, campus: 0 },
        approvers: [superadminAddr],
        decoded: {
          contract: 'PaymentLedger',
          fn: 'grantRole',
          template: 'grantBank' as const,
          programId: null,
          program: null,
          args: [
            { name: 'peran', kind: 'role', value: 'BANK_ROLE' },
            { name: 'alamat', kind: 'address', value: addr(0xba02) },
          ],
          summary: 'Izinkan bank mitra kedua mencatat pembayaran',
        },
        steps: [{ kind: 'proposed' as const, at: NOW_SEC - 3600, tx: h32(0xe003), by: superadminAddr, eta: NOW_SEC + 1800 }],
        proposedAt: NOW_SEC - 3600,
        queuedAt: NOW_SEC - 3600,
        executedAt: null,
        cancelledAt: null,
        reason: { text: r1, matches: true },
      },
    ],
    pauses: [],
    labels: {
      [superadminAddr.toLowerCase()]: 'Superadmin Kemdikti (Simulasi)',
      [addr(0xca01).toLowerCase()]: 'Kampus Simulasi A · S1 Informatika',
      [addr(0xca02).toLowerCase()]: 'Kampus Simulasi B · S1 Sistem Informasi',
      [addr(0xba01).toLowerCase()]: 'Bank Mitra (Simulasi)',
      [addr(0xba02).toLowerCase()]: 'Bank Mitra Kedua (Simulasi)',
    },
    authority: {
      council: {
        address: councilAddr,
        members: [{ address: superadminAddr, kind: 'gov' as const }],
        govThreshold: 1,
        campusThreshold: 0,
        delay: 120,
        minDelay: 120,
      },
      guardian: superadminAddr,
      paused: false,
      pausedUntil: 0,
      programs: [
        { programId: programIdOf(KSA), program: KSA, issuer: addr(0xca01), frozen: false },
        { programId: programIdOf(KSB), program: KSB, issuer: addr(0xca02), frozen: false },
      ],
      banks: [addr(0xba01)],
      funders: [addr(0xf001), addr(0xf002)],
      cardMaxValidity: 540 * DAY,
    },
  } as unknown as GovernanceReport
  return {
    ok: true,
    report,
    registryError: null,
    delay: 120,
    explanations: {
      0: { text: 'Menetapkan batas masa berlaku KTM digital menjadi 540 hari (data simulasi).', origin: 'templat', matches: true },
      1: { text: 'Menambahkan bank mitra kedua agar dapat mencatat bukti pembayaran (data simulasi).', origin: 'templat', matches: true },
    },
  } as unknown as GovernanceView
}
