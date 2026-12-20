import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const __dirname = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const distDir = join(__dirname, 'dist')
const cliOut = join(distDir, 'cli.js')
const libOut = join(distDir, 'index.js')

if (!existsSync(distDir)) {
  mkdirSync(distDir, { recursive: true })
}

// Third-party npm packages stay external (declared as runtime dependencies). The @elise/* workspace packages are
// bundled in, so `npm i @elise/cli` works standalone without needing the monorepo.
const external = ['commander', 'viem', '@openzeppelin/merkle-tree']

console.log('[build] Bundling @elise/cli (CLI + SDK) with esbuild...')

await Promise.all([
  // CLI executable (keeps its shebang).
  build({
    entryPoints: [join(__dirname, 'src', 'cli.ts')],
    outfile: cliOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    external,
    sourcemap: true,
  }),
  // Programmatic library entry.
  build({
    entryPoints: [join(__dirname, 'src', 'index.ts')],
    outfile: libOut,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    external,
    sourcemap: true,
  }),
])

try {
  chmodSync(cliOut, 0o755)
} catch {
  // Ignore on non-posix.
}

// Emit .d.ts type declarations for the library entry.
console.log('[build] Emitting type declarations (tsc)...')
const tscBin = join(dirname(require.resolve('typescript/package.json')), 'bin', 'tsc')
const tsc = spawnSync('node', [tscBin, '-p', join(__dirname, 'tsconfig.build.json')], {
  cwd: __dirname,
  encoding: 'utf8',
  stdio: 'inherit',
})
if (tsc.status !== 0) {
  console.error('[build] Type declaration emit failed.')
  process.exit(1)
}

// tsc rewrites relative `.ts` import extensions in emitted JS but not in .d.ts, so do it here: a `.js` specifier
// resolves to the sibling `.d.ts`, keeping the published types self-contained.
function rewriteDeclarationExtensions(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      rewriteDeclarationExtensions(full)
    } else if (entry.name.endsWith('.d.ts')) {
      const src = readFileSync(full, 'utf8')
      const fixed = src.replace(/(from\s+['"])(\.\.?\/[^'"]+?)\.ts(['"])/g, '$1$2.js$3')
      if (fixed !== src) writeFileSync(full, fixed)
    }
  }
}
rewriteDeclarationExtensions(distDir)

console.log(`[build] Done: ${cliOut}, ${libOut}, and dist/index.d.ts`)
