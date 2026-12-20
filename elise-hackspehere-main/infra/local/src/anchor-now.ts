// `pnpm demo:anchor`: anchor the consortium's latest block to the public chain now (POST /anchor on anchoring-job) in a
// running `pnpm demo`, signed as an operator with this run's secret, instead of waiting for the loop (30 s locally,
// 300 s on Base Sepolia). Rounds with only empty consortium blocks are skipped unless --force.
//
//   pnpm demo:anchor                                   for the default data dir (infra/local/.data)
//   pnpm demo:anchor -- --data-dir <dir>               for a launcher started with --data-dir
//   pnpm demo:anchor -- --data-dir infra/local/.data/base-sepolia   for `pnpm demo -- --public base-sepolia`
//   pnpm demo:anchor -- --force                        anchor even if the consortium only made empty blocks

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ANCHORING_AUDIENCE, signServiceToken } from '@elise/service-auth'
import { RUN_FILE, type RunInfo } from './run-info.ts'
import { call } from './seed.ts'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const { values: opts } = parseArgs({
  args: process.argv.slice(2).filter(a => a !== '--'),
  options: { 'data-dir': { type: 'string', default: join(HERE, '.data') }, force: { type: 'boolean', default: false } },
})

const file = join(resolve(opts['data-dir']), RUN_FILE)
const anchoring = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as RunInfo).anchoring : undefined
if (!anchoring) {
  console.error(`Tidak ada demo yang berjalan untuk ${resolve(opts['data-dir'])} (${RUN_FILE} tidak ada). Jalankan pnpm demo dulu.`)
  process.exit(1)
}
const token = () => signServiceToken(anchoring.secret, { sub: 'operator', role: 'pemerintah', aud: ANCHORING_AUDIENCE })

type Result = { action: string; reason?: string; blockNumber: number; latestAnchored?: number; tx?: string; publicBlock?: number }
try {
  const r = await call<Result>('POST', [{ url: anchoring.url, token }, '/anchor'], { force: opts.force })
  console.log(
    r.action === 'anchored'
      ? `Blok konsorsium #${r.blockNumber} di-anchor ke chain publik (tx ${r.tx}, blok publik #${r.publicBlock}).`
      : r.reason === 'idle'
        ? `Dilewati: sejak blok #${r.latestAnchored} konsorsium hanya membuat blok kosong (pakai --force untuk tetap anchor).`
        : r.reason === 'pending'
          ? `Anchor sebelumnya masih menunggu masuk blok publik; coba lagi sebentar lagi.`
          : `Tidak ada blok baru: #${r.blockNumber} sudah di-anchor (terakhir #${r.latestAnchored}).`,
  )
} catch (e) {
  console.error(`Gagal: ${(e as Error).message}`)
  process.exit(1)
}
