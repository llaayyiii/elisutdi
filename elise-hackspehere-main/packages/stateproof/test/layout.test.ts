// Pins src/layout.ts (the slots and struct fields every proof reads) to the contracts' real storage layout.
//   - always: STORAGE_LAYOUT equals test/storage-layout.json, a snapshot of `forge inspect <Contract> storageLayout`
//   - with Foundry installed (~/.foundry/bin/forge or forge on PATH): the snapshot equals what forge reports now
// After a deliberate layout change: update src/layout.ts, then `UPDATE_LAYOUT=1 node --test test/layout.test.ts`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { STORAGE_LAYOUT } from '../src/layout.ts'

type Snapshot = {
  vars: Record<string, Record<string, number>>
  structs: Record<string, { words: number; fields: Record<string, [number, number, number]> }>
}
const SNAPSHOT = new URL('./storage-layout.json', import.meta.url)
const CONTRACTS = new URL('../../../contracts/', import.meta.url)

function forgeBin(): string | null {
  const local = join(homedir(), '.foundry', 'bin', 'forge')
  if (existsSync(local)) return local
  try {
    execFileSync('forge', ['--version'], { stdio: 'ignore' })
    return 'forge'
  } catch {
    return null
  }
}

type Inspect = {
  storage: { label: string; slot: string; offset: number; type: string }[]
  types: Record<string, { label: string; numberOfBytes: string; members?: { label: string; slot: string; offset: number; type: string }[] }>
}

/** The parts of each contract's layout that STORAGE_LAYOUT names, read from forge. */
function fromForge(forge: string): Snapshot {
  const out: Snapshot = { vars: {}, structs: {} }
  const inspect = (c: string) =>
    JSON.parse(execFileSync(forge, ['inspect', c, 'storageLayout', '--json'], { cwd: CONTRACTS, encoding: 'utf8' })) as Inspect
  const cache = new Map<string, Inspect>()
  const of = (c: string) => cache.get(c) ?? cache.set(c, inspect(c)).get(c)!
  for (const [contract, vars] of Object.entries(STORAGE_LAYOUT.vars)) {
    const j = of(contract)
    out.vars[contract] = Object.fromEntries(
      Object.keys(vars).map(name => {
        const v = j.storage.find(s => s.label === name)
        assert.ok(v, `${contract}.${name} is no longer a storage variable`)
        return [name, Number(v.slot)]
      }),
    )
  }
  for (const name of Object.keys(STORAGE_LAYOUT.structs)) {
    const contract = name.split('.')[0] as string
    const j = of(contract)
    const t = Object.values(j.types).find(x => x.label === `struct ${name}`)
    assert.ok(t?.members, `struct ${name} not found in forge inspect ${contract}`)
    out.structs[name] = {
      words: Number(t.numberOfBytes) / 32,
      fields: Object.fromEntries(
        t.members.map(m => [m.label, [Number(m.slot), m.offset, Number(j.types[m.type]?.numberOfBytes)] as [number, number, number]]),
      ),
    }
  }
  return out
}

const snapshot = (): Snapshot => JSON.parse(readFileSync(SNAPSHOT, 'utf8'))
const plain = (v: unknown) => JSON.parse(JSON.stringify(v))

test('src/layout.ts matches the committed storage layout snapshot', () => {
  assert.deepEqual(plain(STORAGE_LAYOUT), snapshot())
})

test('the snapshot matches forge inspect storageLayout (skipped without Foundry)', t => {
  const forge = forgeBin()
  if (!forge) return t.skip('Foundry not installed')
  const live = fromForge(forge)
  if (process.env.UPDATE_LAYOUT === '1') writeFileSync(SNAPSHOT, `${JSON.stringify(live, null, 2)}\n`)
  assert.deepEqual(live, snapshot(), 'a contract storage layout changed: update src/layout.ts and the snapshot (UPDATE_LAYOUT=1)')
})
