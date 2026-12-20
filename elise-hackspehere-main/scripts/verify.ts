// The full quality gate: runs every step in order and stops at the first failure.
// Usage: corepack pnpm@10 verify
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pnpm } from './pnpm.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

const foundryBin = join(homedir(), '.foundry', 'bin')
const env = {
  ...process.env,
  PATH: [join(root, 'node_modules', '.bin'), ...(existsSync(foundryBin) ? [foundryBin] : []), process.env.PATH ?? ''].join(delimiter),
}

type Step = { name: string; cmd: string[]; cwd?: string; env?: Record<string, string> }

const steps: Step[] = [
  { name: 'biome check', cmd: ['biome', 'check', '.'] },
  { name: 'forge fmt --check', cmd: ['forge', 'fmt', '--check'], cwd: 'contracts' },
  { name: 'typecheck', cmd: [...pnpm, 'run', 'typecheck'] },
  { name: 'unit test (pnpm -r test)', cmd: [...pnpm, '-r', '--if-present', 'test'] },
  { name: 'forge test', cmd: ['forge', 'test'], cwd: 'contracts' },
  { name: 'build verifier', cmd: [...pnpm, 'run', 'build:verifier'] },
  { name: 'build web', cmd: [...pnpm, 'run', 'build:web'] },
  // the portal was just built; the e2e files reuse that build instead of running `next build` each
  { name: 'test:e2e', cmd: [...pnpm, 'run', 'test:e2e'], env: { ELISE_E2E_PORTAL_BUILT: '1' } },
  { name: 'test:demo', cmd: [...pnpm, 'run', 'test:demo'] },
]

const results: { name: string; ok: boolean; seconds: number }[] = []
const line = (s: string) => process.stdout.write(`${s}\n`)

for (const [i, step] of steps.entries()) {
  line(`\n▶ [${i + 1}/${steps.length}] ${step.name}`)
  const started = performance.now()
  const [bin = '', ...args] = step.cmd
  const r = spawnSync(bin, args, { cwd: join(root, step.cwd ?? '.'), env: { ...env, ...step.env }, stdio: 'inherit' })
  const seconds = (performance.now() - started) / 1000
  const ok = r.status === 0
  results.push({ name: step.name, ok, seconds })
  if (!ok) {
    if (r.error) line(`  ${r.error.message}`)
    break
  }
}

line('\nRingkasan verify')
for (const r of results) line(`  ${r.ok ? '✔' : '✘'} ${r.name.padEnd(28)} ${r.seconds.toFixed(1).padStart(6)} s`)
for (const s of steps.slice(results.length)) line(`  - ${s.name.padEnd(28)}  dilewati`)
const failed = results.find(r => !r.ok)
const total = results.reduce((t, r) => t + r.seconds, 0)
line(failed ? `\nGAGAL di "${failed.name}" (${total.toFixed(0)} s)` : `\nSemua ${steps.length} langkah lolos (${total.toFixed(0)} s)`)
process.exit(failed ? 1 : 0)
