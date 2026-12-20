// `pnpm demo:process`: one round of the PDDikti check queue (POST /process on pddikti-attester) in a running
// `pnpm demo`, signed as PDDikti with this run's secret. The same as "Proses antrean" in the portal.
//
//   pnpm demo:process                          for the default data dir (infra/local/.data)
//   pnpm demo:process -- --data-dir <dir>      for a launcher started with --data-dir

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { reportStatusLabel } from '@elise/credentials/labels'
import { ATTESTER_AUDIENCE, signServiceToken } from '@elise/service-auth'
import { RUN_FILE, type RunInfo } from './run-info.ts'
import { call, type Endpoint } from './seed.ts'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const { values: opts } = parseArgs({
  args: process.argv.slice(2).filter(a => a !== '--'),
  options: { 'data-dir': { type: 'string', default: join(HERE, '.data') } },
})

const file = join(resolve(opts['data-dir']), RUN_FILE)
if (!existsSync(file)) {
  console.error(`Tidak ada demo yang berjalan untuk ${resolve(opts['data-dir'])} (${RUN_FILE} tidak ada). Jalankan pnpm demo dulu.`)
  process.exit(1)
}
const { attester } = JSON.parse(readFileSync(file, 'utf8')) as RunInfo
const endpoint: Endpoint = {
  url: attester.url,
  token: () => signServiceToken(attester.secret, { sub: 'pddikti', role: 'pemerintah', aud: ATTESTER_AUDIENCE }),
}

try {
  const items = await call<{ program: string; semester: number; action: string; status?: string; note?: string }[]>('POST', [
    endpoint,
    '/process',
  ])
  if (!items.length) console.log('Antrean PDDikti kosong.')
  for (const i of items)
    console.log(
      `${i.program} semester ${i.semester}: ${i.action}${i.status ? ` (${reportStatusLabel(i.status)})` : ''}${i.note ? ` - ${i.note}` : ''}`,
    )
} catch (e) {
  console.error(`Gagal: ${(e as Error).message}`)
  process.exit(1)
}
