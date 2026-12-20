// apps/verifier: a vite build into any folder, rebuilt only when its sources changed, and its config.json for
// a given pair of chains.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ConsortiumDeployment, PinnedValidator, PublicDeployment } from '@elise/chain'
import { configFromDeployments, type ProgramNames } from '@elise/verifier/deployments'

export const VERIFIER_APP = fileURLToPath(new URL('../../../apps/verifier/', import.meta.url))
const PACKAGES = fileURLToPath(new URL('../../../packages/', import.meta.url))

/** `vite build` of apps/verifier into `outDir` (emptied first). */
export function viteBuild(outDir: string) {
  const vite = join(VERIFIER_APP, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(vite)) throw new Error(`vite tidak ditemukan di ${vite}; jalankan pnpm install`)
  const res = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: VERIFIER_APP,
    encoding: 'utf8',
    timeout: 180_000,
  })
  if (res.status !== 0) throw new Error(`vite build gagal:\n${res.stdout}\n${res.stderr}`)
}

function newestMtime(path: string): number {
  if (!existsSync(path)) return 0
  const s = statSync(path)
  if (!s.isDirectory()) return s.mtimeMs
  let newest = s.mtimeMs
  for (const name of readdirSync(path))
    if (name !== 'node_modules' && name !== 'dist' && name !== 'public') newest = Math.max(newest, newestMtime(join(path, name)))
  return newest
}

/** Newest modification time among the files that end up in the verifier bundle. */
export function verifierSourcesMtime(): number {
  const app = ['src', 'index.html', 'nilai', 'ijazah', 'dokumen', 'kwitansi', 'ktm', 'vite.config.ts', 'package.json'].map(p =>
    join(VERIFIER_APP, p),
  )
  const pkgs = ['chain', 'credentials', 'hashing', 'stateproof'].map(p => join(PACKAGES, p, 'src'))
  return Math.max(...[...app, ...pkgs].map(newestMtime))
}

/** Builds into `dir` unless an earlier build there is newer than every source. Returns whether it built. */
export function ensureVerifierBuild(dir: string): boolean {
  const stamp = join(dir, '.sources-mtime')
  const sources = verifierSourcesMtime()
  if (existsSync(join(dir, 'index.html')) && existsSync(stamp) && Number(readFileSync(stamp, 'utf8')) >= sources) return false
  const tmp = `${dir}.build-${process.pid}`
  viteBuild(tmp)
  writeFileSync(join(tmp, '.sources-mtime'), String(sources))
  rmSync(dir, { recursive: true, force: true })
  renameSync(tmp, dir)
  return true
}

export const verifierConfig = (
  dep: ConsortiumDeployment,
  pub: PublicDeployment,
  rpc: { consortium: string; public: string },
  names?: ProgramNames,
  portalUrl?: string,
  publicNetwork?: { name: string | null; explorer: string | null },
  explainUrl?: string,
  validators?: PinnedValidator[],
) =>
  configFromDeployments(dep, pub, {
    consortiumRpc: rpc.consortium,
    publicRpc: rpc.public,
    names,
    portalUrl,
    publicNetwork,
    explainUrl,
    validators,
  })
