// Read-only views of the consortium chain (AcademicAnchor). No keys, no writes.
import { readFileSync } from 'node:fs'
import {
  academicAnchorAbi,
  type Connection,
  type ConsortiumDeployment,
  connect,
  OBJECTION_STATE,
  objectionOverdue,
  objectionRegistryAbi,
  programIdOf,
  STATUS,
} from '@elise/chain'
import { config } from './config.ts'
import { demoChainSim, demoObjectionCounts, demoStatusGrid, KSA, KSB } from './demo-mode.ts'
import type { Status } from './services.ts'

export type ProgramSemester = {
  program: string
  semester: number
  status: Status
  countDiff: number
  aligned: boolean
  reports: number
  checks: number
  /** a campus seal is in and the round is not finished */
  openRound: boolean
  lastAt: number | null
}

const ZERO = /^0x0{64}$/

let cached: { key: string; conn: Connection; dep: ConsortiumDeployment } | undefined
function chain() {
  const c = config().chain
  if (!c) return null
  const key = `${c.rpcUrl}|${c.chainId}|${c.deployment}`
  if (cached?.key !== key) {
    const dep = JSON.parse(readFileSync(c.deployment, 'utf8')) as ConsortiumDeployment
    if (dep.chainId !== c.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${c.chainId}`)
    cached = { key, conn: connect(c.rpcUrl, c.chainId), dep }
  }
  return cached
}

export const chainConfigured = () => config().chain !== null || demoChainSim()

/** The consortium connection and deployment (read-only), or null without chain config. */
export function consortium(): { conn: Connection; dep: ConsortiumDeployment } | null {
  const ch = chain()
  return ch ? { conn: ch.conn, dep: ch.dep } : null
}

/**
 * Where a student's wallet signs to: the chain id and the contracts whose EIP-712 domains it signs for (refund
 * confirmations in PaymentLedger, fund acknowledgements in EducationFund). Null without chain config.
 */
export function signingTargets(): { chainId: number; payments: `0x${string}`; fund: `0x${string}` } | null {
  const ch = chain()
  return ch ? { chainId: ch.dep.chainId, payments: ch.dep.payments, fund: ch.dep.fund } : null
}

/** Where a student's wallet signs NIK bindings: EthereumDIDRegistry's EIP-712 domain. Null without chain config. */
export function didTarget(): { chainId: number; registry: `0x${string}` } | null {
  const ch = chain()
  return ch ? { chainId: ch.dep.chainId, registry: ch.dep.did } : null
}

/** Where holder requests for a diploma (DiplomaSBT) or KTM (StudentCardRegistry) are signed. Null without chain config. */
export function holderTargets(): { chainId: number; sbt: `0x${string}`; cards: `0x${string}` } | null {
  const ch = chain()
  return ch ? { chainId: ch.dep.chainId, sbt: ch.dep.sbt, cards: ch.dep.cards } : null
}

/** Programs registered in the deployment, or an empty list without chain config. */
export function registeredPrograms(): string[] {
  const ch = chain()
  return ch ? ch.dep.programCodes : demoChainSim() ? [KSA, KSB] : []
}

export async function programSemester(program: string, semester: number): Promise<ProgramSemester> {
  const ch = chain()
  if (!ch) {
    if (demoChainSim()) return demoStatusGrid([program], [semester])[0] as ProgramSemester
    throw new Error('Jaringan ELISE belum dikonfigurasi (CONSORTIUM_RPC_URL)')
  }
  const anchor = { address: ch.dep.anchor, abi: academicAnchorAbi } as const
  const programId = programIdOf(program)
  const args = [programId, semester] as const
  const [[s, countDiff], alignedRoot, round, [issuer, authority]] = await Promise.all([
    ch.conn.client.readContract({ ...anchor, functionName: 'status', args }),
    ch.conn.client.readContract({ ...anchor, functionName: 'alignedRoot', args }),
    ch.conn.client.readContract({ ...anchor, functionName: 'round', args }),
    ch.conn.client.readContract({ ...anchor, functionName: 'history', args }),
  ])
  const times = [...issuer, ...authority].map(e => Number(e.timestamp))
  return {
    program,
    semester,
    status: STATUS[s] ?? 'MENUNGGU',
    countDiff: Number(countDiff),
    aligned: !ZERO.test(alignedRoot),
    reports: issuer.length,
    checks: authority.length,
    openRound: !ZERO.test(round.issuerSeal) && !(round.issuerRevealed && round.authorityRevealed),
    lastAt: times.length ? Math.max(...times) : null,
  }
}

/** Every program × semester; a failed read becomes an error entry instead of failing the page. */
export async function statusGrid(programs: string[], semesters: number[]) {
  return Promise.all(
    programs.flatMap(program =>
      semesters.map(async semester => {
        try {
          return { ok: true as const, ...(await programSemester(program, semester)) }
        } catch (e) {
          return { ok: false as const, program, semester, error: (e as Error).message.split('\n')[0] ?? 'gagal membaca jaringan ELISE' }
        }
      }),
    ),
  )
}

/** Where a student's wallet signs a FileObjection: the chain id and ObjectionRegistry. Null without chain config. */
export function objectionTarget(): { chainId: number; registry: `0x${string}` } | null {
  const ch = chain()
  return ch ? { chainId: ch.dep.chainId, registry: ch.dep.objections } : null
}

export type ObjectionCounts = { program: string; total: number; open: number; overdue: number; escalated: number; resolved: number }

/**
 * Objections per program straight from ObjectionRegistry: only states and times, never the text (which stays with the
 * campus). Open = not RESOLVED; overdue = open with no step for longer than OBJECTION_SLA_SEC.
 */
export async function objectionCounts(programs: string[]): Promise<ObjectionCounts[]> {
  const ch = chain()
  if (!ch) {
    if (demoChainSim()) return demoObjectionCounts(programs)
    throw new Error('Jaringan ELISE belum dikonfigurasi (CONSORTIUM_RPC_URL)')
  }
  const reg = { address: ch.dep.objections, abi: objectionRegistryAbi } as const
  const now = Math.floor(Date.now() / 1000)
  return Promise.all(
    programs.map(async program => {
      const ids = await ch.conn.client.readContract({ ...reg, functionName: 'objectionsOf', args: [programIdOf(program)] })
      const all = await Promise.all(ids.map(id => ch.conn.client.readContract({ ...reg, functionName: 'objection', args: [id] })))
      const states = all.map(o => ({ state: OBJECTION_STATE[o.state] ?? 'NONE', updatedAt: Number(o.updatedAt) }))
      return {
        program,
        total: states.length,
        open: states.filter(s => s.state !== 'RESOLVED').length,
        overdue: states.filter(s => objectionOverdue(s.state, s.updatedAt, now)).length,
        escalated: states.filter(s => s.state === 'ESCALATED').length,
        resolved: states.filter(s => s.state === 'RESOLVED').length,
      }
    }),
  )
}
