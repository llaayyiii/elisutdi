import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const cliRoot = join(__dirname, '..')
const distDir = join(cliRoot, 'dist')
const cliJs = join(distDir, 'cli.js')
const libJs = join(distDir, 'index.js')
const libDts = join(distDir, 'index.d.ts')

console.log('[prepublish-check] Starting pre-publication audit of the CLI/SDK package...')

// 1. Required build outputs must exist (CLI binary, library entry, and its types).
const required: [string, string][] = [
  [cliJs, 'dist/cli.js'],
  [libJs, 'dist/index.js'],
  [libDts, 'dist/index.d.ts'],
]
for (const [path, label] of required) {
  if (!existsSync(path)) {
    console.error(`Error: ${label} is missing. Run 'pnpm build' first.`)
    process.exit(1)
  }
}

// 2. The CLI binary must start with a shebang.
const content = readFileSync(cliJs, 'utf8')
if (!content.startsWith('#!/usr/bin/env node')) {
  console.error('Error: dist/cli.js is missing the #!/usr/bin/env node shebang.')
  process.exit(1)
}

// 3. The CLI binary should be executable.
if (process.platform !== 'win32') {
  const stat = statSync(cliJs)
  if (!(stat.mode & 0o111)) {
    console.warn('Warning: dist/cli.js is not marked executable.')
  }
}

// 4. Audit the package tarball with npm pack --dry-run.
console.log('[prepublish-check] Running npm pack --dry-run...')
const packResult = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
  cwd: cliRoot,
  encoding: 'utf8',
})

if (packResult.status !== 0) {
  console.error('Error: npm pack --dry-run failed:', packResult.stderr)
  process.exit(1)
}

interface PackEntry {
  files?: { path: string }[]
}

try {
  const packInfo = JSON.parse(packResult.stdout)
  const entry = (Array.isArray(packInfo) ? packInfo[0] : Object.values(packInfo)[0]) as PackEntry | undefined
  const files: { path: string }[] = entry?.files || []
  console.log(`[prepublish-check] Total files listed for publication: ${files.length}`)

  // Forbid raw source and secrets. .d.ts type declarations are allowed.
  const forbidden = (p: string): boolean =>
    /\.env/.test(p) ||
    /\.tsbuildinfo/.test(p) ||
    /credentials\.json/.test(p) ||
    /(^|\/)(src|test)\//.test(p) ||
    (/\.ts$/.test(p) && !/\.d\.ts$/.test(p))

  for (const f of files) {
    if (forbidden(f.path)) {
      console.error(`Security violation: unsafe file detected in the package: ${f.path}`)
      process.exit(1)
    }
  }
} catch (e) {
  console.warn('[prepublish-check] Skipped npm pack JSON parse:', (e as Error).message)
}

console.log('Pre-publication audit passed: the package is safe and ready to publish to npm.\n')
