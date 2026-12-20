// Official tariffs of this program in FeeSchedule, published with the campus key. Amounts are public data and stored in
// the clear on-chain; each change appends a version with a reason hash. The reason text stays in the campus database,
// so the campus can show why a tariff changed while the chain keeps only its hash.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type ConsortiumDeployment, chainFor, feeScheduleAbi, programIdOf, revertName, rpcTransport, send } from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { FEE_TYPE, type FeeType } from '@elise/hashing'
import type { Hono } from 'hono'
import { createPublicClient, type Hex, keccak256, type PublicClient, toHex, zeroHash } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { guards } from './auth.ts'
import { fail } from './errors.ts'

type FeesConfig = {
  campusKey: Hex
  programCode: string
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  dataDir: string
  rpcPollMs?: number
}

const FEE_NAMES = Object.fromEntries(Object.entries(FEE_TYPE).map(([k, v]) => [v, k])) as Record<number, FeeType>

export type TariffVersion = {
  amount: number
  effectiveFrom: number
  publishedAt: number
  publisher: Hex
  reasonHash: Hex
  reason: string | null
}
export type Tariff = {
  academicYear: number
  feeType: FeeType
  golongan: number
  /** the version in force at the latest block, null when every version takes effect later */
  current: { amount: number; effectiveFrom: number } | null
  versions: TariffVersion[]
}

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

function openReasons(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'fees.db')
  }
  const db = new DatabaseSync(path)
  db.exec('create table if not exists reasons(reason_hash text primary key, reason text not null)')
  return db
}

const intIn = (v: unknown, name: string, min: number, max: number) => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  if (!Number.isInteger(n) || (n as number) < min || (n as number) > max) throw fail(400, `${name} tidak valid`)
  return n as number
}

export function createFees(config: FeesConfig) {
  const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
  const programId = programIdOf(config.programCode)
  const account = privateKeyToAccount(config.campusKey)
  const chain = chainFor(config.chainId, config.rpcUrl)
  const conn = {
    chain,
    client: createPublicClient({
      chain,
      transport: rpcTransport(config.rpcUrl),
      pollingInterval: config.rpcPollMs ?? 4000,
    }) as PublicClient,
  }
  const fees = { address: dep.fees, abi: feeScheduleAbi } as const
  const db = openReasons(config.dataDir)
  const exclusive = serial()
  const reasonOf = (hash: Hex) =>
    hash === zeroHash
      ? null
      : ((db.prepare('select reason from reasons where reason_hash = ?').get(hash)?.reason as string | undefined) ?? null)

  /** Every tariff this program ever published, with all versions and the one in force now. */
  async function list(): Promise<Tariff[]> {
    const keys = await conn.client.readContract({ ...fees, functionName: 'tariffs', args: [programId] })
    const rows = await Promise.all(
      keys.map(async k => {
        const args = [programId, k.academicYear, k.feeType, k.golongan] as const
        const [history, [now, found]] = await Promise.all([
          conn.client.readContract({ ...fees, functionName: 'history', args }),
          conn.client.readContract({ ...fees, functionName: 'current', args }),
        ])
        return {
          academicYear: k.academicYear,
          feeType: FEE_NAMES[k.feeType] ?? (String(k.feeType) as FeeType),
          golongan: k.golongan,
          current: found ? { amount: Number(now.amount), effectiveFrom: Number(now.effectiveFrom) } : null,
          versions: history.map(v => ({
            amount: Number(v.amount),
            effectiveFrom: Number(v.effectiveFrom),
            publishedAt: Number(v.publishedAt),
            publisher: v.publisher,
            reasonHash: v.reasonHash,
            reason: reasonOf(v.reasonHash),
          })),
        }
      }),
    )
    return rows.sort((a, b) => b.academicYear - a.academicYear || a.feeType.localeCompare(b.feeType) || a.golongan - b.golongan)
  }

  /**
   * Publish a tariff (a new version when it exists). `effectiveFrom` defaults to now; a moment before the latest block
   * is moved up to it, so "now" never lands in the future of the chain clock. A change needs a reason.
   */
  function publish(b: Record<string, unknown>) {
    const academicYear = intIn(b.academicYear, 'academicYear', 2000, 9999)
    if (typeof b.feeType !== 'string' || !(b.feeType in FEE_TYPE)) throw fail(400, 'feeType tidak dikenal')
    const feeType = b.feeType as FeeType
    const golongan = intIn(b.golongan ?? 0, 'golongan', 0, 255)
    const amount = intIn(b.amount, 'amount', 1, 1e15)
    const wanted =
      b.effectiveFrom === undefined || b.effectiveFrom === null || b.effectiveFrom === ''
        ? 0
        : intIn(b.effectiveFrom, 'effectiveFrom', 1, 2 ** 40)
    const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 1000) : ''
    return exclusive(async () => {
      const args = [programId, academicYear, FEE_TYPE[feeType], golongan] as const
      const [count, block] = await Promise.all([
        conn.client.readContract({ ...fees, functionName: 'versionCount', args }),
        conn.client.getBlock(),
      ])
      if (count > 0n && !reason) throw fail(400, 'Perubahan tarif wajib disertai alasan')
      const effectiveFrom = Math.max(wanted, Number(block.timestamp))
      const reasonHash = reason ? keccak256(toHex(reason)) : zeroHash
      if (reason) db.prepare('insert or ignore into reasons values (?, ?)').run(reasonHash, reason)
      try {
        const { hash } = await send(conn, account, {
          ...fees,
          functionName: 'publish',
          args: [...args, BigInt(amount), BigInt(effectiveFrom), reasonHash],
        })
        return { academicYear, feeType, golongan, amount, effectiveFrom, reasonHash, tx: hash, version: Number(count) }
      } catch (e) {
        const name = revertName(e)
        if (name === 'NoChange') throw fail(409, 'Tarif dan tanggal berlaku sama dengan versi terakhir')
        if (name === 'BadEffectiveFrom') throw fail(400, 'Tanggal berlaku tidak boleh mundur dari versi terakhir')
        throw e
      }
    })
  }

  return { list, publish, close: () => db.close() }
}

export type Fees = ReturnType<typeof createFees>

/** Tariffs are public: campus staff, government and the program's students read them; only the admin publishes. */
export function mountFees(app: Hono, fees: Fees, may: ReturnType<typeof guards>) {
  app.get('/fees', async c => {
    may.anyOfProgram(c)
    return c.json(await fees.list())
  })
  app.post('/fees', async c => {
    may.admin(c)
    const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
    return c.json(await fees.publish(b), 201)
  })
}
