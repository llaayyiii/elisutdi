// Exports contract ABIs from Foundry build output (contracts/out) into typed `as const` modules, so viem
// knows every function, event and error signature and the ABI can never drift from the contracts.
// Run via `pnpm abi` from the repo root (builds first). test/abi.test.ts fails when these files are stale.
import { readFileSync, writeFileSync } from 'node:fs'

export const CONTRACTS = [
  'GovernanceCouncil',
  'AcademicAnchor',
  'DiplomaSBT',
  'EthereumDIDRegistry',
  'PaymentLedger',
  'DocumentRegistry',
  'EducationFund',
  'FeeSchedule',
  'ObjectionRegistry',
  'StudentCardRegistry',
  'AnchorRegistry',
] as const

const out = new URL('../../../contracts/out/', import.meta.url)
const dir = new URL('../src/abi/', import.meta.url)
const camel = (name: string) => name[0]!.toLowerCase() + name.slice(1)

export function render(name: string) {
  const artifact = JSON.parse(readFileSync(new URL(`${name}.sol/${name}.json`, out), 'utf8'))
  return `// Generated from contracts/out/${name}.sol/${name}.json by scripts/export-abi.ts — do not edit.\nexport const ${camel(name)}Abi = ${JSON.stringify(artifact.abi, null, 2)} as const\n`
}

export function renderIndex() {
  return `${CONTRACTS.map(n => `export { ${camel(n)}Abi } from './${n}.ts'`).join('\n')}\n`
}

if (import.meta.main) {
  for (const name of CONTRACTS) writeFileSync(new URL(`${name}.ts`, dir), render(name))
  writeFileSync(new URL('index.ts', dir), renderIndex())
  console.log(`wrote ${CONTRACTS.length} ABIs to packages/chain/src/abi`)
}
