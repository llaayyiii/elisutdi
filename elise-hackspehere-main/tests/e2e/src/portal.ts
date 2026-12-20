// The portal (apps/web) as a real Next.js production server: `next build`, then `next start` on a free loopback port
// with the env pointing at the in-process services. Stopped on cleanup.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freePort, onCleanup } from './harness.ts'

export const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'apps', 'web')
const NEXT = join(WEB_DIR, 'node_modules', 'next', 'dist', 'bin', 'next')

const baseEnv = () => ({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NEXT_TELEMETRY_DISABLED: '1' })

/** `next build`; skipped when ELISE_E2E_PORTAL_BUILT=1 and a build exists (verify and CI build the portal once beforehand). */
export function buildPortal() {
  if (process.env.ELISE_E2E_PORTAL_BUILT === '1' && existsSync(join(WEB_DIR, '.next', 'BUILD_ID'))) return
  const r = spawnSync(process.execPath, [NEXT, 'build'], {
    cwd: WEB_DIR,
    env: { ...baseEnv(), NODE_ENV: 'production' },
    encoding: 'utf8',
    timeout: 300_000,
  })
  if (r.status !== 0) throw new Error(`next build gagal:\n${(r.stdout ?? '').slice(-3000)}\n${(r.stderr ?? '').slice(-3000)}`)
}

/** Starts `next start` and resolves once it answers. */
export async function startPortal(env: Record<string, string>): Promise<{ url: string; log: () => string }> {
  const port = await freePort()
  let log = ''
  const child = spawn(process.execPath, [NEXT, 'start', '--port', String(port), '--hostname', '127.0.0.1'], {
    cwd: WEB_DIR,
    env: { ...baseEnv(), NODE_ENV: 'production', ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', d => (log += d))
  child.stderr.on('data', d => (log += d))
  const kill = () => {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGTERM')
    } catch {}
  }
  process.once('exit', kill)
  onCleanup(
    () =>
      new Promise<void>(resolve => {
        if (child.exitCode !== null) return resolve()
        child.once('exit', () => resolve())
        kill()
        setTimeout(() => {
          try {
            if (child.pid) process.kill(-child.pid, 'SIGKILL')
          } catch {}
          resolve()
        }, 5000)
      }),
  )
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error(`next start berhenti:\n${log}`)
    try {
      const res = await fetch(`${url}/masuk`, { redirect: 'manual' })
      if (res.status < 500) return { url, log: () => log }
    } catch {}
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`next start tidak menjawab di ${url}:\n${log}`)
}
