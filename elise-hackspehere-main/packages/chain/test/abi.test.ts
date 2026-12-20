import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CONTRACTS, render, renderIndex } from '../scripts/export-abi.ts'
import { programIdOf } from '../src/index.ts'

const built = existsSync(new URL('../../../contracts/out/AcademicAnchor.sol/AcademicAnchor.json', import.meta.url))
const committed = (file: string) => readFileSync(new URL(`../src/abi/${file}`, import.meta.url), 'utf8')

test('typed ABIs match the current contract build (run `pnpm abi` if not)', {
  skip: !built && 'contracts/out missing: run forge build',
}, () => {
  for (const name of CONTRACTS) assert.equal(committed(`${name}.ts`), render(name), `${name}.ts is stale`)
  assert.equal(committed('index.ts'), renderIndex())
})

test('programIdOf matches keccak256(bytes(code)) used by Deploy.s.sol', () => {
  // cast keccak "KSA/S1-INFORMATIKA"
  assert.equal(programIdOf('KSA/S1-INFORMATIKA'), '0x66c3e53bcafce1a546bfe0a073afd31669261e12c270d960002ce626617a6a4f')
})
