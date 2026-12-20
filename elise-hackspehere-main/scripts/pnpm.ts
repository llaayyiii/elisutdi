// Runs pnpm with the given arguments, using the pnpm that started this script when there is one: nested `pnpm` is
// often not on PATH when pnpm itself came from corepack. Used by the root `test` script and by verify.ts.
//
//   node scripts/pnpm.ts -r --if-present test
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const execPath = process.env.npm_execpath
/** Command prefix for pnpm: [node, pnpm.cjs] of the invoking pnpm, else corepack. */
export const pnpm: string[] = execPath && /pnpm/.test(execPath) ? [process.execPath, execPath] : ['corepack', 'pnpm@10']

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [bin = '', ...args] = [...pnpm, ...process.argv.slice(2)]
  const r = spawnSync(bin, args, { stdio: 'inherit' })
  if (r.error) console.error(`pnpm tidak bisa dijalankan: ${r.error.message}`)
  process.exit(r.status ?? 1)
}
