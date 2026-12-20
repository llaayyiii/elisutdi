// The public verifier app in a real browser: build apps/verifier into a temp dir, write its config.json for the
// running anvils, serve it as plain static files on a free port, and drive it with headless Chromium
// (playwright-core with a Chromium that is already installed; nothing is downloaded).
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ConsortiumDeployment, PublicDeployment } from '@elise/chain'
import { serveStatic as serveDir, verifierConfig, viteBuild } from '@elise/local'
import type { ProgramNames } from '@elise/verifier/deployments'
import type { Browser } from 'playwright-core'
import { freePort, onCleanup } from './harness.ts'

/** `vite build` of apps/verifier into a fresh temp dir (removed on cleanup). */
export function buildVerifier(): string {
  const out = mkdtempSync(join(tmpdir(), 'elise-verifier-'))
  onCleanup(() => rmSync(out, { recursive: true, force: true }))
  viteBuild(out)
  return out
}

export function writeVerifierConfig(
  dir: string,
  dep: ConsortiumDeployment,
  pub: PublicDeployment,
  rpc: { consortium: string; public: string },
  names?: ProgramNames,
) {
  const config = verifierConfig(dep, pub, rpc, names)
  writeFileSync(join(dir, 'config.json'), JSON.stringify(config, null, 2))
  return config
}

/** Plain static file server (directory → index.html), like any static host. Closed on cleanup. */
export async function serveStatic(dir: string): Promise<string> {
  const server = await serveDir(dir, { port: await freePort() })
  onCleanup(server.close)
  return server.url
}

/** An installed Chromium: $CHROMIUM_PATH, or the newest one in the Playwright browser cache. */
export function findChromium(): string | null {
  if (process.env.CHROMIUM_PATH) return existsSync(process.env.CHROMIUM_PATH) ? process.env.CHROMIUM_PATH : null
  const caches = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ]
  const candidates = [
    [
      'chromium_headless_shell-',
      [
        'chrome-headless-shell-mac-arm64/chrome-headless-shell',
        'chrome-headless-shell-mac-x64/chrome-headless-shell',
        'chrome-mac/headless_shell',
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-linux/headless_shell',
      ],
    ],
    [
      'chromium-',
      [
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
      ],
    ],
  ] as const
  for (const cache of caches) {
    if (!cache || !existsSync(cache)) continue
    const dirs = readdirSync(cache)
    for (const [prefix, bins] of candidates) {
      const versions = dirs
        .filter(d => d.startsWith(prefix) && /^\d+$/.test(d.slice(prefix.length)))
        .sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)))
      for (const v of versions) for (const bin of bins) if (existsSync(join(cache, v, bin))) return join(cache, v, bin)
    }
  }
  return null
}

/** Headless Chromium, or the reason it can't be started here. Closed on cleanup. */
export async function launchBrowser(): Promise<Browser | string> {
  const executablePath = findChromium()
  if (!executablePath) return 'tidak ada Chromium terpasang (set CHROMIUM_PATH)'
  try {
    const { chromium } = await import('playwright-core')
    const browser = await chromium.launch({ executablePath, headless: true })
    onCleanup(() => browser.close())
    return browser
  } catch (e) {
    return `Chromium tidak bisa dijalankan: ${(e as Error).message.split('\n')[0]}`
  }
}
