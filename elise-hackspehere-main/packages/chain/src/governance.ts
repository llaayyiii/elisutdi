// Governance: the fixed proposal templates the superadmin may put to the GovernanceCouncil, their calldata, a decoder
// that turns any proposal's calldata back into readable text, and a reader that rebuilds every proposal, every pause
// and the current authority (campus keys, roles, guardians) from chain state and events alone. Browser-safe and
// read-only: the governance service sends with its own account; the portal and anyone else only read.
import {
  type Abi,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  type Hex,
  isAddress,
  keccak256,
  type PublicClient,
  toHex,
  zeroAddress,
  zeroHash,
} from 'viem'
import { academicAnchorAbi } from './abi/AcademicAnchor.ts'
import { diplomaSBTAbi } from './abi/DiplomaSBT.ts'
import { educationFundAbi } from './abi/EducationFund.ts'
import { governanceCouncilAbi } from './abi/GovernanceCouncil.ts'
import { paymentLedgerAbi } from './abi/PaymentLedger.ts'
import { studentCardRegistryAbi } from './abi/StudentCardRegistry.ts'
import type { PublishedExplanation } from './explanation.ts'
import type { ConsortiumDeployment } from './index.ts'

/** The contracts a council proposal may name, from the consortium deployment. */
export type GovernedDeployment = Pick<ConsortiumDeployment, 'council' | 'anchor' | 'sbt' | 'payments' | 'fund' | 'cards' | 'programCodes'>

// ---- reasons ----

/** Every proposal carries a written reason; its hash is the proposal's on-chain `descriptionHash`. */
export const MIN_REASON_LENGTH = 10
export const MAX_REASON_LENGTH = 2000

/** keccak256 of the reason's UTF-8 bytes: what goes on-chain as `descriptionHash` (and after a guardian pause call). */
export const reasonHash = (reason: string): Hex => keccak256(toHex(reason))

/** The reason as it is hashed: trimmed, line endings normalised. Throws a TemplateError when too short or too long. */
export function normalizeReason(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : ''
  if (text.length < MIN_REASON_LENGTH) throw new TemplateError(`Alasan wajib diisi (minimal ${MIN_REASON_LENGTH} karakter)`)
  if (text.length > MAX_REASON_LENGTH) throw new TemplateError(`Alasan paling panjang ${MAX_REASON_LENGTH} karakter`)
  return text
}

// ---- roles ----

const role = (name: string) => keccak256(toHex(name))
export const ROLES = {
  DEFAULT_ADMIN_ROLE: zeroHash,
  AUTHORITY: role('AUTHORITY'),
  GUARDIAN: role('GUARDIAN'),
  BANK: role('BANK'),
  FUNDER: role('FUNDER'),
} as const
export const roleName = (r: Hex) =>
  (Object.entries(ROLES).find(([, v]) => v.toLowerCase() === r.toLowerCase())?.[0] as keyof typeof ROLES | undefined) ?? null

// ---- templates ----

export const TEMPLATE_IDS = [
  'registerProgram',
  'rotateIssuer',
  'suspendIssuer',
  'grantBank',
  'revokeBank',
  'grantFunder',
  'revokeFunder',
  'setCardMaxValidity',
  'unpause',
  'pauseUntil',
] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]
export type TemplateField = 'program' | 'newProgram' | 'account' | 'days'

/**
 * What each template does, in the plain words the portal shows (docs/istilah.md). Contract and function names stay
 * out of `title` and `description`; the decoded call carries them for the technical details.
 */
export const TEMPLATES: Record<TemplateId, { title: string; description: string; fields: readonly TemplateField[] }> = {
  registerProgram: {
    title: 'Daftarkan prodi baru',
    description:
      'Prodi baru tercatat di jaringan ELISE bersama alamat kunci kampusnya. Setelah usulan dijalankan, kampus itu bisa mengirim laporan semester, menerbitkan ijazah dan KTM, dan mencatat dokumen dengan kuncinya sendiri. Kode prodi tidak bisa diganti setelah terdaftar.',
    fields: ['newProgram', 'account'],
  },
  rotateIssuer: {
    title: 'Ganti kunci kampus',
    description:
      'Kunci lama prodi langsung tidak bisa mencatat apa pun lagi (laporan, ijazah, KTM, dokumen, buku bayar); kunci baru menggantikannya. Laporan yang masih menunggu pemeriksaan PDDikti harus dikirim ulang dengan kunci baru.',
    fields: ['program', 'account'],
  },
  suspendIssuer: {
    title: 'Bekukan kunci kampus',
    description: 'Prodi tidak bisa mencatat apa pun sampai dewan memasang kunci baru. Catatan yang sudah ada tetap tersimpan.',
    fields: ['program'],
  },
  grantBank: {
    title: 'Izinkan bank mitra baru mencatat pembayaran',
    description: 'Bank mitra baru boleh mencatat pembayaran mahasiswa (UKT dan biaya lain) di jaringan ELISE.',
    fields: ['account'],
  },
  revokeBank: {
    title: 'Hentikan bank mitra mencatat pembayaran',
    description: 'Bank itu tidak bisa lagi mencatat pembayaran baru di jaringan ELISE; catatan lamanya tetap tersimpan.',
    fields: ['account'],
  },
  grantFunder: {
    title: 'Izinkan pemberi dana baru menyalurkan beasiswa',
    description: 'Pemberi dana baru (pemda, yayasan) boleh membuat dana beasiswa dan menyetujui penerimanya di jaringan ELISE.',
    fields: ['account'],
  },
  revokeFunder: {
    title: 'Hentikan pemberi dana menyalurkan beasiswa',
    description:
      'Pemberi dana itu tidak bisa lagi membuat dana atau menyetujui penerima baru; pencairan yang sudah tercatat tetap tersimpan.',
    fields: ['account'],
  },
  setCardMaxValidity: {
    title: 'Ubah masa berlaku maksimum KTM',
    description: 'Batas masa berlaku KTM digital, dihitung dari saat laporan semester dasarnya terverifikasi (30–1460 hari).',
    fields: ['days'],
  },
  unpause: {
    title: 'Akhiri jeda pencatatan',
    description: 'Semua pencatatan (laporan, ijazah, KTM, dokumen, pembayaran) berjalan lagi.',
    fields: [],
  },
  pauseUntil: {
    title: 'Perpanjang jeda pencatatan',
    description:
      'Hentikan semua pencatatan sampai sejumlah hari setelah usulan ini dijalankan (1–60 hari), misalnya selama insiden panjang.',
    fields: ['days'],
  },
}

export class TemplateError extends Error {}

export const isTemplate = (v: unknown): v is TemplateId => typeof v === 'string' && (TEMPLATE_IDS as readonly string[]).includes(v)

/** keccak256(code), as Deploy.s.sol registers it. */
const programIdOf = (code: string): Hex => keccak256(toHex(code))

/** A program code: campus code, a slash, the program (`KSA/S1-INFORMATIKA`): capitals, digits and dashes, ≤ 64 characters. */
export const PROGRAM_CODE_PATTERN = /^[A-Z0-9]{2,12}\/[A-Z0-9]+(?:-[A-Z0-9]+)*$/
export const isProgramCode = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && PROGRAM_CODE_PATTERN.test(v)

export type TemplateParams = { program?: unknown; newProgram?: unknown; account?: unknown; days?: unknown }

/** The checked inputs of a template: the program code and id, the account, and/or a number of days. */
export type TemplateArgs = { program?: string; programId?: Hex; account?: Hex; days?: number }

const MIN_CARD_DAYS = 30
const MAX_CARD_DAYS = 4 * 365
const MAX_PAUSE_DAYS = 60
const DAY = 86_400

function intIn(v: unknown, min: number, max: number, what: string) {
  const n = typeof v === 'string' ? Number(v.trim()) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max)
    throw new TemplateError(`${what} harus bilangan bulat ${min}–${max}`)
  return n
}

/** Checks the inputs a template needs (and only those); throws a TemplateError with an Indonesian message. */
export function templateArgs(dep: Pick<GovernedDeployment, 'programCodes'>, template: TemplateId, params: TemplateParams): TemplateArgs {
  const out: TemplateArgs = {}
  for (const field of TEMPLATES[template].fields) {
    if (field === 'program') {
      const code = typeof params.program === 'string' ? params.program.trim() : ''
      if (!dep.programCodes.includes(code)) throw new TemplateError('Pilih prodi yang terdaftar')
      out.program = code
      out.programId = programIdOf(code)
    } else if (field === 'newProgram') {
      const code = typeof params.newProgram === 'string' ? params.newProgram.trim().toUpperCase() : ''
      if (!isProgramCode(code))
        throw new TemplateError(
          'Kode prodi harus berbentuk KODEKAMPUS/JENJANG-NAMA (huruf besar, angka, tanda hubung), mis. KSC/S1-STATISTIKA',
        )
      if (dep.programCodes.includes(code)) throw new TemplateError('Prodi itu sudah terdaftar')
      out.program = code
      out.programId = programIdOf(code)
    } else if (field === 'account') {
      const a = typeof params.account === 'string' ? params.account.trim() : ''
      if (!isAddress(a, { strict: false }) || a.toLowerCase() === zeroAddress)
        throw new TemplateError('Alamat harus alamat Ethereum yang sah (0x…)')
      out.account = getAddress(a)
    } else
      out.days =
        template === 'pauseUntil'
          ? intIn(params.days, 1, MAX_PAUSE_DAYS, 'Lama jeda (hari)')
          : intIn(params.days, MIN_CARD_DAYS, MAX_CARD_DAYS, 'Masa berlaku (hari)')
  }
  return out
}

/**
 * Target and calldata of a template. `pauseUntil` needs the chain time and the council delay: the pause runs until
 * `days` after the earliest moment the proposal can execute.
 */
export function encodeTemplate(
  dep: GovernedDeployment,
  template: TemplateId,
  a: TemplateArgs,
  ctx: { now: number; delay: number } = { now: 0, delay: 0 },
): { target: Hex; data: Hex } {
  switch (template) {
    case 'registerProgram':
      return {
        target: dep.anchor,
        data: encodeFunctionData({ abi: academicAnchorAbi, functionName: 'registerProgram', args: [a.programId as Hex, a.account as Hex] }),
      }
    case 'rotateIssuer':
    case 'suspendIssuer':
      return {
        target: dep.anchor,
        data: encodeFunctionData({
          abi: academicAnchorAbi,
          functionName: 'rotateIssuer',
          args: [a.programId as Hex, template === 'suspendIssuer' ? zeroAddress : (a.account as Hex)],
        }),
      }
    case 'grantBank':
    case 'revokeBank':
      return {
        target: dep.payments,
        data: encodeFunctionData({
          abi: paymentLedgerAbi,
          functionName: template === 'grantBank' ? 'grantRole' : 'revokeRole',
          args: [ROLES.BANK, a.account as Hex],
        }),
      }
    case 'grantFunder':
    case 'revokeFunder':
      return {
        target: dep.fund,
        data: encodeFunctionData({
          abi: educationFundAbi,
          functionName: template === 'grantFunder' ? 'grantRole' : 'revokeRole',
          args: [ROLES.FUNDER, a.account as Hex],
        }),
      }
    case 'setCardMaxValidity':
      return {
        target: dep.cards,
        data: encodeFunctionData({ abi: studentCardRegistryAbi, functionName: 'setMaxValidity', args: [BigInt((a.days as number) * DAY)] }),
      }
    case 'unpause':
      return { target: dep.anchor, data: encodeFunctionData({ abi: academicAnchorAbi, functionName: 'unpause' }) }
    case 'pauseUntil':
      return {
        target: dep.anchor,
        data: encodeFunctionData({
          abi: academicAnchorAbi,
          functionName: 'pauseUntil',
          args: [BigInt(ctx.now + ctx.delay + (a.days as number) * DAY)],
        }),
      }
  }
}

// ---- decoding ----

export type DecodedArg = { name: string; value: string; kind: 'address' | 'program' | 'role' | 'duration' | 'time' | 'raw' }

/** What a proposal does, in words: which contract, which function, which template it matches, and the arguments. */
export type DecodedCall = {
  contract: string
  fn: string
  template: TemplateId | null
  title: string
  summary: string
  args: DecodedArg[]
  /** the program it affects (code), when it names one */
  program: string | null
  programId: Hex | null
}

const CONTRACTS: { key: keyof GovernedDeployment; name: string; abi: Abi }[] = [
  { key: 'council', name: 'GovernanceCouncil', abi: governanceCouncilAbi },
  { key: 'anchor', name: 'AcademicAnchor', abi: academicAnchorAbi },
  { key: 'sbt', name: 'DiplomaSBT', abi: diplomaSBTAbi },
  { key: 'payments', name: 'PaymentLedger', abi: paymentLedgerAbi },
  { key: 'fund', name: 'EducationFund', abi: educationFundAbi },
  { key: 'cards', name: 'StudentCardRegistry', abi: studentCardRegistryAbi },
]

export const contractName = (dep: GovernedDeployment, address: string) =>
  CONTRACTS.find(c => typeof dep[c.key] === 'string' && (dep[c.key] as string).toLowerCase() === address.toLowerCase())?.name ?? null

export const programCodeOf = (dep: Pick<GovernedDeployment, 'programCodes'>, programId: string) =>
  dep.programCodes.find(c => programIdOf(c).toLowerCase() === programId.toLowerCase()) ?? null

const fmtTime = (sec: number) =>
  new Date(sec * 1000).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })
const days = (sec: bigint) => `${Number(sec) / DAY} hari`

/** Turns a proposal's target and calldata into readable text. Unknown targets or functions are shown raw, never hidden. */
export function decodeCall(dep: GovernedDeployment, target: Hex, data: Hex): DecodedCall {
  const contract = CONTRACTS.find(c => (dep[c.key] as string | undefined)?.toLowerCase() === target.toLowerCase())
  const raw: DecodedCall = {
    contract: contract?.name ?? target,
    fn: data.slice(0, 10),
    template: null,
    title: 'Perubahan di luar templat',
    summary: `Panggilan ${data.slice(0, 10)} ke ${contract?.name ?? target}`,
    args: [{ name: 'calldata', value: data, kind: 'raw' }],
    program: null,
    programId: null,
  }
  if (!contract) return raw
  let fn: string
  let args: readonly unknown[]
  try {
    const d = decodeFunctionData({ abi: contract.abi, data })
    fn = d.functionName
    args = (d.args ?? []) as readonly unknown[]
  } catch {
    return raw
  }
  const base = { contract: contract.name, fn, program: null, programId: null } as const
  const generic: DecodedCall = {
    ...base,
    template: null,
    title: 'Perubahan di luar templat',
    summary: `${contract.name}.${fn}(${args.map(String).join(', ')})`,
    args: args.map((v, i) => ({ name: `arg${i}`, value: String(v), kind: 'raw' as const })),
  }

  if (contract.name === 'AcademicAnchor' && fn === 'registerProgram') {
    const [programId, issuer] = args as [Hex, Hex]
    const code = programCodeOf(dep, programId)
    return {
      ...base,
      template: 'registerProgram',
      title: TEMPLATES.registerProgram.title,
      summary: `Daftarkan prodi baru ${code ?? `${programId.slice(0, 10)}…`} dengan kunci kampus ${issuer}`,
      args: [
        { name: 'prodi', value: code ?? programId, kind: 'program' },
        { name: 'kunci kampus', value: issuer, kind: 'address' },
      ],
      program: code,
      programId,
    }
  }
  if (contract.name === 'AcademicAnchor' && fn === 'rotateIssuer') {
    const [programId, next] = args as [Hex, Hex]
    const code = programCodeOf(dep, programId)
    const name = code ?? `${programId.slice(0, 10)}…`
    const suspend = next.toLowerCase() === zeroAddress
    return {
      ...base,
      template: suspend ? 'suspendIssuer' : 'rotateIssuer',
      title: suspend ? TEMPLATES.suspendIssuer.title : TEMPLATES.rotateIssuer.title,
      summary: suspend ? `Bekukan kunci kampus ${name}` : `Ganti kunci kampus ${name} ke ${next}`,
      args: [
        { name: 'prodi', value: code ?? programId, kind: 'program' },
        { name: 'kunci baru', value: suspend ? 'tidak ada (dibekukan)' : next, kind: 'address' },
      ],
      program: code,
      programId,
    }
  }
  if ((fn === 'grantRole' || fn === 'revokeRole') && args.length === 2) {
    const [r, account] = args as [Hex, Hex]
    const rn = roleName(r) ?? r
    const grant = fn === 'grantRole'
    const template: TemplateId | null =
      contract.name === 'PaymentLedger' && rn === 'BANK'
        ? grant
          ? 'grantBank'
          : 'revokeBank'
        : contract.name === 'EducationFund' && rn === 'FUNDER'
          ? grant
            ? 'grantFunder'
            : 'revokeFunder'
          : null
    const summary: Partial<Record<TemplateId, string>> = {
      grantBank: `Izinkan ${account} mencatat pembayaran sebagai bank mitra`,
      revokeBank: `Hentikan ${account} mencatat pembayaran baru sebagai bank mitra`,
      grantFunder: `Izinkan ${account} membuat dana beasiswa dan menyetujui penerimanya`,
      revokeFunder: `Hentikan ${account} membuat dana beasiswa atau menyetujui penerima baru`,
    }
    return {
      ...base,
      template,
      // a role no template grants is still shown with its technical name: nothing is hidden
      title: template ? TEMPLATES[template].title : `${grant ? 'Beri' : 'Cabut'} izin lain (${rn})`,
      summary:
        (template && summary[template]) ??
        `${grant ? 'Beri' : 'Cabut'} peran ${rn} di ${contract.name} ${grant ? 'kepada' : 'dari'} ${account}`,
      args: [
        { name: 'peran', value: rn, kind: 'role' },
        { name: 'alamat', value: account, kind: 'address' },
      ],
    }
  }
  if (contract.name === 'StudentCardRegistry' && fn === 'setMaxValidity') {
    const [v] = args as [bigint]
    return {
      ...base,
      template: 'setCardMaxValidity',
      title: TEMPLATES.setCardMaxValidity.title,
      summary: `Ubah masa berlaku maksimum KTM menjadi ${days(v)}`,
      args: [{ name: 'masa berlaku maksimum', value: days(v), kind: 'duration' }],
    }
  }
  if (contract.name === 'AcademicAnchor' && fn === 'unpause')
    return {
      ...base,
      template: 'unpause',
      title: TEMPLATES.unpause.title,
      summary: 'Akhiri jeda: semua pencatatan di jaringan ELISE berjalan lagi',
      args: [],
    }
  if (contract.name === 'AcademicAnchor' && fn === 'pauseUntil') {
    const [until] = args as [bigint]
    return {
      ...base,
      template: 'pauseUntil',
      title: TEMPLATES.pauseUntil.title,
      summary: `Hentikan semua pencatatan di jaringan ELISE sampai ${fmtTime(Number(until))} WIB`,
      args: [{ name: 'jeda sampai', value: String(until), kind: 'time' }],
    }
  }
  return generic
}

// ---- reading the chain ----

export const PROPOSAL_STATE = ['PENDING', 'QUEUED', 'READY', 'EXECUTED', 'CANCELLED'] as const
export type ProposalState = (typeof PROPOSAL_STATE)[number]
export const PROPOSAL_STATE_LABEL: Record<ProposalState, string> = {
  PENDING: 'Menunggu persetujuan',
  QUEUED: 'Masa tunggu',
  READY: 'Siap dijalankan',
  EXECUTED: 'Dijalankan',
  CANCELLED: 'Dibatalkan',
}
/** Still able to take effect. */
export const isOpenProposal = (s: ProposalState) => s === 'PENDING' || s === 'QUEUED' || s === 'READY'

export type ProposalStep = {
  kind: 'proposed' | 'approved' | 'approvalRevoked' | 'queued' | 'unqueued' | 'executed' | 'cancelled'
  at: number
  tx: Hex
  by: Hex | null
  /** for `queued`: when it may execute */
  eta: number | null
}

export type ProposalView = {
  id: number
  target: Hex
  data: Hex
  descriptionHash: Hex
  proposer: Hex
  state: ProposalState
  /** set while the threshold is met */
  eta: number | null
  approvals: { gov: number; campus: number }
  approvers: Hex[]
  decoded: DecodedCall
  proposedAt: number
  queuedAt: number | null
  executedAt: number | null
  cancelledAt: number | null
  steps: ProposalStep[]
}

export type PauseEvent = {
  kind: 'paused' | 'unpaused'
  by: Hex
  /** the council (unpause, pauseUntil) or a guardian */
  byCouncil: boolean
  until: number | null
  at: number
  tx: Hex
  /** the 32 bytes after the call's arguments, when the sender attached a reason hash there (the governance service does) */
  reasonHash: Hex | null
}

export type RoleHolders = { contract: string; address: Hex; role: string; holders: Hex[] }

export type AuthorityView = {
  council: {
    address: Hex
    members: { address: Hex; group: 'PEMERINTAH' | 'KAMPUS' }[]
    requiredGov: number
    requiredCampus: number
    delay: number
  }
  programs: { program: string | null; programId: Hex; issuer: Hex; suspended: boolean; rotations: number }[]
  roles: RoleHolders[]
  pause: { paused: boolean; pausedUntil: number; pauseWindow: number; guardians: { address: Hex; readyAt: number }[] }
  cardMaxValidity: number
}

export type GovernanceSnapshot = {
  chainTime: number
  proposals: ProposalView[]
  pauses: PauseEvent[]
  authority: AuthorityView
}

type Log = { blockNumber: bigint | null; logIndex: number | null; transactionHash: Hex | null; args: Record<string, unknown> }
/**
 * Besu refuses eth_getLogs over more than 5000 blocks (`--rpc-max-logs-range`), and a long-running consortium is past
 * that. Events are read in windows of LOG_WINDOW blocks, and what was read is kept per client and contract event, so a
 * later poll only reads the blocks added since. QBFT blocks are final, so a cached range never changes.
 */
const LOG_WINDOW = 4000n
const logCache = new WeakMap<object, Map<string, { to: bigint; logs: Log[] }>>()
async function eventsUpTo(client: PublicClient, address: Hex, abi: Abi, eventName: string, head: bigint): Promise<Log[]> {
  let byKey = logCache.get(client)
  if (!byKey) {
    byKey = new Map()
    logCache.set(client, byKey)
  }
  const key = `${address.toLowerCase()}:${eventName}`
  const seen = byKey.get(key) ?? { to: -1n, logs: [] }
  const logs = [...seen.logs]
  for (let from = seen.to + 1n; from <= head; from += LOG_WINDOW) {
    const to = from + LOG_WINDOW - 1n < head ? from + LOG_WINDOW - 1n : head
    logs.push(...((await client.getContractEvents({ address, abi, eventName, fromBlock: from, toBlock: to } as never)) as unknown as Log[]))
  }
  byKey.set(key, { to: head > seen.to ? head : seen.to, logs })
  return logs
}

const order = (a: Log, b: Log) => Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n)) || (a.logIndex ?? 0) - (b.logIndex ?? 0)

/**
 * Every proposal (state from the contract, steps and times from its events), every pause and unpause, and who holds
 * which power right now, from the consortium chain alone. Needs no key and trusts no service.
 */
export async function readGovernance(client: PublicClient, dep: GovernedDeployment): Promise<GovernanceSnapshot> {
  const council = { address: dep.council, abi: governanceCouncilAbi } as const
  const anchor = { address: dep.anchor, abi: academicAnchorAbi } as const
  const latest = await client.getBlock({ blockTag: 'latest' })
  const events = async (address: Hex, abi: Abi, eventName: string) =>
    [...(await eventsUpTo(client, address, abi, eventName, latest.number))].sort(order)

  const [count, requiredGov, requiredCampus, delay] = await Promise.all([
    client.readContract({ ...council, functionName: 'proposalCount' }),
    client.readContract({ ...council, functionName: 'requiredGov' }),
    client.readContract({ ...council, functionName: 'requiredCampus' }),
    client.readContract({ ...council, functionName: 'delay' }),
  ])
  const names = ['Proposed', 'Approved', 'ApprovalRevoked', 'Queued', 'Unqueued', 'Executed', 'Cancelled', 'MemberAdded', 'MemberRemoved']
  const [councilLogs, paused, unpaused, registered, rotated, ...roleLogs] = await Promise.all([
    Promise.all(names.map(n => events(dep.council, governanceCouncilAbi, n).then(l => l.map(x => ({ ...x, eventName: n }))))).then(a =>
      a.flat().sort(order),
    ),
    events(dep.anchor, academicAnchorAbi, 'Paused'),
    events(dep.anchor, academicAnchorAbi, 'Unpaused'),
    events(dep.anchor, academicAnchorAbi, 'ProgramRegistered'),
    events(dep.anchor, academicAnchorAbi, 'IssuerRotated'),
    ...[dep.anchor, dep.payments, dep.fund].flatMap(address =>
      ['RoleGranted', 'RoleRevoked'].map(n =>
        events(address, academicAnchorAbi, n).then(l => l.map(x => ({ ...x, eventName: n, contract: address }))),
      ),
    ),
  ])

  // block timestamps, fetched once per block
  const blockTimes = new Map<bigint, Promise<number>>()
  const timeOf = (bn: bigint | null) => {
    const key = bn ?? 0n
    if (!blockTimes.has(key))
      blockTimes.set(
        key,
        client.getBlock({ blockNumber: key }).then(b => Number(b.timestamp)),
      )
    return blockTimes.get(key) as Promise<number>
  }

  // proposals
  const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i))
  const proposals = await Promise.all(
    ids.map(async id => {
      const [p, s, [gov, campus]] = await Promise.all([
        client.readContract({ ...council, functionName: 'proposal', args: [id] }),
        client.readContract({ ...council, functionName: 'state', args: [id] }),
        client.readContract({ ...council, functionName: 'tally', args: [id] }),
      ])
      const mine = councilLogs.filter(l => l.args.id === id)
      const steps: ProposalStep[] = await Promise.all(
        mine.map(async l => ({
          kind: (
            {
              Proposed: 'proposed',
              Approved: 'approved',
              ApprovalRevoked: 'approvalRevoked',
              Queued: 'queued',
              Unqueued: 'unqueued',
              Executed: 'executed',
              Cancelled: 'cancelled',
            } as const
          )[l.eventName as 'Proposed'],
          at: await timeOf(l.blockNumber),
          tx: l.transactionHash as Hex,
          by: ((l.args.member ?? l.args.proposer ?? null) as Hex | null) ?? null,
          eta: l.eventName === 'Queued' ? Number(l.args.eta) : null,
        })),
      )
      const approved = new Map<string, Hex>()
      for (const st of steps) {
        if (st.kind === 'approved' && st.by) approved.set(st.by.toLowerCase(), st.by)
        if (st.kind === 'approvalRevoked' && st.by) approved.delete(st.by.toLowerCase())
      }
      const last = (k: ProposalStep['kind']) => steps.filter(x => x.kind === k).at(-1)?.at ?? null
      const state = PROPOSAL_STATE[s] ?? 'PENDING'
      return {
        id: Number(id),
        target: p.target,
        data: p.data,
        descriptionHash: p.descriptionHash,
        proposer: p.proposer,
        state,
        eta: p.eta > 0n && isOpenProposal(state) ? Number(p.eta) : null,
        approvals: { gov: Number(gov), campus: Number(campus) },
        approvers: [...approved.values()],
        decoded: decodeCall(dep, p.target, p.data),
        proposedAt: last('proposed') ?? 0,
        queuedAt: last('queued'),
        executedAt: last('executed'),
        cancelledAt: last('cancelled'),
        steps,
      } satisfies ProposalView
    }),
  )

  // pauses: the reason hash, if any, sits after the call's own arguments in the transaction input
  const suffixOf = async (tx: Hex | null, argBytes: number): Promise<Hex | null> => {
    if (!tx) return null
    const input = (await client.getTransaction({ hash: tx })).input
    const expected = 2 + 8 + argBytes * 2
    return input.length === expected + 64 && input.startsWith('0x') ? (`0x${input.slice(expected)}` as Hex) : null
  }
  const pauses: PauseEvent[] = await Promise.all(
    [...paused.map(l => ({ ...l, kind: 'paused' as const })), ...unpaused.map(l => ({ ...l, kind: 'unpaused' as const }))]
      .sort(order)
      .map(async l => {
        const by = l.args.by as Hex
        const byCouncil = by.toLowerCase() === dep.council.toLowerCase()
        return {
          kind: l.kind,
          by,
          byCouncil,
          until: l.kind === 'paused' ? Number(l.args.until) : null,
          at: await timeOf(l.blockNumber),
          tx: l.transactionHash as Hex,
          reasonHash: l.kind === 'paused' && !byCouncil ? await suffixOf(l.transactionHash, 0) : null,
        }
      }),
  )

  // members
  const members = new Map<string, { address: Hex; group: 'PEMERINTAH' | 'KAMPUS' }>()
  for (const l of councilLogs) {
    if (l.eventName === 'MemberAdded')
      members.set((l.args.member as string).toLowerCase(), {
        address: l.args.member as Hex,
        group: Number(l.args.group) === 1 ? 'PEMERINTAH' : 'KAMPUS',
      })
    if (l.eventName === 'MemberRemoved') members.delete((l.args.member as string).toLowerCase())
  }

  // programs and their current keys
  const programIds = [...new Set(registered.map(l => (l.args.programId as Hex).toLowerCase()))] as Hex[]
  const programs = await Promise.all(
    programIds.map(async programId => {
      const issuer = await client.readContract({ ...anchor, functionName: 'programIssuer', args: [programId] })
      return {
        program: programCodeOf(dep, programId),
        programId,
        issuer,
        suspended: issuer.toLowerCase() === zeroAddress,
        rotations: rotated.filter(l => (l.args.programId as string).toLowerCase() === programId).length,
      }
    }),
  )

  // role holders, replayed from RoleGranted / RoleRevoked
  const holders = new Map<string, Map<string, Hex>>()
  for (const l of (roleLogs.flat() as (Log & { eventName: string; contract: Hex })[]).sort(order)) {
    const key = `${l.contract.toLowerCase()}|${(l.args.role as string).toLowerCase()}`
    const set = holders.get(key) ?? new Map<string, Hex>()
    const account = l.args.account as Hex
    if (l.eventName === 'RoleGranted') set.set(account.toLowerCase(), account)
    else set.delete(account.toLowerCase())
    holders.set(key, set)
  }
  const holdersOf = (contract: Hex, r: Hex) => [...(holders.get(`${contract.toLowerCase()}|${r.toLowerCase()}`)?.values() ?? [])]
  const roles: RoleHolders[] = [
    { contract: 'AcademicAnchor', address: dep.anchor, role: 'AUTHORITY', holders: holdersOf(dep.anchor, ROLES.AUTHORITY) },
    { contract: 'AcademicAnchor', address: dep.anchor, role: 'GUARDIAN', holders: holdersOf(dep.anchor, ROLES.GUARDIAN) },
    { contract: 'PaymentLedger', address: dep.payments, role: 'BANK', holders: holdersOf(dep.payments, ROLES.BANK) },
    { contract: 'EducationFund', address: dep.fund, role: 'BANK', holders: holdersOf(dep.fund, ROLES.BANK) },
    { contract: 'EducationFund', address: dep.fund, role: 'FUNDER', holders: holdersOf(dep.fund, ROLES.FUNDER) },
    {
      contract: 'AcademicAnchor',
      address: dep.anchor,
      role: 'DEFAULT_ADMIN_ROLE',
      holders: holdersOf(dep.anchor, ROLES.DEFAULT_ADMIN_ROLE),
    },
  ]

  const guardians = roles[1]?.holders ?? []
  const [pausedUntil, pauseWindow, isPaused, cardMaxValidity, readyAt] = await Promise.all([
    client.readContract({ ...anchor, functionName: 'pausedUntil' }),
    client.readContract({ ...anchor, functionName: 'pauseWindow' }),
    client.readContract({ ...anchor, functionName: 'paused' }),
    client.readContract({ address: dep.cards, abi: studentCardRegistryAbi, functionName: 'maxValidity' }),
    Promise.all(guardians.map(g => client.readContract({ ...anchor, functionName: 'guardianReadyAt', args: [g] }))),
  ])

  return {
    chainTime: Number(latest.timestamp),
    proposals,
    pauses,
    authority: {
      council: {
        address: dep.council,
        members: [...members.values()],
        requiredGov: Number(requiredGov),
        requiredCampus: Number(requiredCampus),
        delay: Number(delay),
      },
      programs,
      roles,
      pause: {
        paused: isPaused,
        pausedUntil: Number(pausedUntil),
        pauseWindow: Number(pauseWindow),
        guardians: guardians.map((address, i) => ({ address, readyAt: Number(readyAt[i] ?? 0n) })),
      },
      cardMaxValidity: Number(cardMaxValidity),
    },
  }
}

// ---- reasons, from the governance service ----

/**
 * What the governance service publishes (GET /public/registry): the reason text behind each description hash and each
 * guardian pause, and names for institutional addresses. Nothing here is trusted: every text is hashed again and
 * compared with what the chain holds.
 */
const sameHex = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase()

export type PublicRegistry = {
  reasons: { hash: Hex; reason: string; template: string; createdAt: string }[]
  pauses: { tx: Hex; hash: Hex; reason: string; createdAt: string }[]
  labels: Record<string, string>
  /** codes of programs proposed after the deployment (only their keccak256 is on-chain); each is checked on use */
  programs?: { code: string; programId: Hex }[]
  /** plain-language explanations of proposals (see explanation.ts); absent from registries published before them */
  explanations?: PublishedExplanation[]
}

/** The registry's program codes whose keccak256 really is the id they claim. */
export function verifiedPrograms(reg: Pick<PublicRegistry, 'programs'> | null): Map<string, string> {
  const out = new Map<string, string>()
  for (const p of reg?.programs ?? [])
    if (isProgramCode(p.code) && sameHex(programIdOf(p.code), p.programId)) out.set(p.programId.toLowerCase(), p.code)
  return out
}

/** Names a decoded call's program from the published codes when the deployment file doesn't know it. */
function nameProgram(d: DecodedCall, codes: Map<string, string>): DecodedCall {
  if (d.program || !d.programId) return d
  const code = codes.get(d.programId.toLowerCase())
  if (!code) return d
  return {
    ...d,
    program: code,
    summary: d.summary.replace(`${d.programId.slice(0, 10)}…`, code),
    args: d.args.map(a => (a.kind === 'program' && sameHex(a.value, d.programId) ? { ...a, value: code } : a)),
  }
}

/** The published reason and whether its hash equals the one on-chain; null when none was published. */
export type ReasonCheck = { text: string; matches: boolean } | null

export type ProposalWithReason = ProposalView & { reason: ReasonCheck }
export type PauseWithReason = PauseEvent & { reason: ReasonCheck }
export type GovernanceReport = Omit<GovernanceSnapshot, 'proposals' | 'pauses'> & {
  proposals: ProposalWithReason[]
  pauses: PauseWithReason[]
  labels: Record<string, string>
}

/** Joins the chain snapshot with the published reasons, re-hashing every text. */
export function attachReasons(s: GovernanceSnapshot, reg: PublicRegistry | null): GovernanceReport {
  const check = (text: string | undefined, onChain: Hex | null): ReasonCheck =>
    text === undefined ? null : { text, matches: sameHex(reasonHash(text), onChain) }
  const labels: Record<string, string> = {}
  for (const [k, v] of Object.entries(reg?.labels ?? {})) if (isAddress(k, { strict: false })) labels[k.toLowerCase()] = v
  const codes = verifiedPrograms(reg)
  return {
    ...s,
    authority: s.authority?.programs
      ? {
          ...s.authority,
          programs: s.authority.programs.map(p => ({ ...p, program: p.program ?? codes.get(p.programId.toLowerCase()) ?? null })),
        }
      : s.authority,
    proposals: s.proposals.map(p => ({
      ...p,
      decoded: p.decoded ? nameProgram(p.decoded, codes) : p.decoded,
      reason: check(reg?.reasons.find(r => sameHex(r.hash, p.descriptionHash))?.reason, p.descriptionHash),
    })),
    pauses: s.pauses.map(p => ({ ...p, reason: check(reg?.pauses.find(r => sameHex(r.tx, p.tx))?.reason, p.reasonHash) })),
    labels,
  }
}
