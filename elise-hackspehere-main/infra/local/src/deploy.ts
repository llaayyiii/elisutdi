// Deploys with contracts/script/Deploy.s.sol through `forge script`. The script writes
// contracts/deployments/<kind>-<chainId>.json and a broadcast log under contracts/broadcast/.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Hex } from 'viem'
import { FOUNDRY_BIN } from './anvil.ts'
import { addr, COUNCIL_DELAY_SEC, FUNDERS, KEYS, PROGRAMS, superadminKey } from './parties.ts'

export const CONTRACTS = fileURLToPath(new URL('../../../contracts/', import.meta.url))

export type DeploymentKind = 'consortium' | 'public'
const SCRIPT: Record<DeploymentKind, string> = { consortium: 'DeployConsortium', public: 'DeployPublic' }

export function deploymentPaths(kind: DeploymentKind, chainId: number) {
  return {
    file: join(CONTRACTS, 'deployments', `${kind}-${chainId}.json`),
    broadcast: join(CONTRACTS, 'broadcast', 'Deploy.s.sol', String(chainId)),
  }
}

/** Removes what one deploy left in contracts/ (deployment JSON, broadcast log) and prunes empty folders. */
export function removeDeploymentFiles(kind: DeploymentKind, chainId: number) {
  const { file, broadcast } = deploymentPaths(kind, chainId)
  rmSync(file, { force: true })
  rmSync(broadcast, { recursive: true, force: true })
  for (const d of [join(CONTRACTS, 'deployments'), join(CONTRACTS, 'broadcast', 'Deploy.s.sol'), join(CONTRACTS, 'broadcast')])
    if (existsSync(d) && readdirSync(d).length === 0) rmdirSync(d)
}

/** sha256 over every .sol file in contracts/src and contracts/script: changes whenever a redeploy would differ. */
export function contractsFingerprint(): string {
  const hash = createHash('sha256')
  for (const dir of ['src', 'script']) {
    const files = (readdirSync(join(CONTRACTS, dir), { recursive: true }) as string[]).filter(f => f.endsWith('.sol')).sort()
    for (const f of files)
      hash
        .update(`${dir}/${f}\0`)
        .update(readFileSync(join(CONTRACTS, dir, f)))
        .update('\0')
  }
  return hash.digest('hex')
}

/**
 * contractsFingerprint plus the deploy configuration (roles, programs, council and its timelock): a persisted chain
 * deployed with other parties is redeployed, not reused.
 */
export function deploymentFingerprint(delaySec = COUNCIL_DELAY_SEC): string {
  return createHash('sha256')
    .update(contractsFingerprint())
    .update(JSON.stringify({ consortium: consortiumVars(delaySec), public: publicVars(undefined, delaySec) }))
    .digest('hex')
}

/**
 * The council as Deploy.s.sol reads it from env: the superadmin alone (no campus members), one approval, the timelock.
 * The demo's timelock floor (COUNCIL_MIN_DELAY) is the demo timelock itself, so the short demo delay deploys while the
 * council still can't vote it any lower; Deploy.s.sol defaults the floor to 7 days for every other deployment.
 */
export function governanceVars(delaySec = COUNCIL_DELAY_SEC): Record<string, string> {
  return {
    COUNCIL_GOV: addr(superadminKey()),
    COUNCIL_REQUIRED_GOV: '1',
    COUNCIL_REQUIRED_CAMPUS: '0',
    COUNCIL_DELAY: String(delaySec),
    COUNCIL_MIN_DELAY: String(delaySec),
  }
}

/** DeployConsortium env: PDDikti as AUTHORITY, the bank as BANK, each education-fund funder as FUNDER, one issuer per program. */
export function consortiumVars(delaySec = COUNCIL_DELAY_SEC): Record<string, string> {
  return {
    ...governanceVars(delaySec),
    GUARDIAN: addr(superadminKey()),
    AUTHORITY: addr(KEYS.pddikti),
    BANK: addr(KEYS.bank),
    FUNDERS: FUNDERS.map(f => addr(f.key)).join(','),
    PROGRAM_CODES: PROGRAMS.map(p => p.code).join(','),
    PROGRAM_ISSUERS: PROGRAMS.map(p => addr(p.key)).join(','),
  }
}

/** DeployPublic env: the same single-superadmin council, `anchorer` as ANCHORER. */
export const publicVars = (anchorer: Hex = addr(KEYS.anchorer), delaySec = COUNCIL_DELAY_SEC): Record<string, string> => ({
  ...governanceVars(delaySec),
  ANCHORER: anchorer,
})

/** Runs one Deploy.s.sol contract against `rpcUrl` and returns the path of the deployment JSON it wrote. */
export function forgeDeploy(kind: DeploymentKind, rpcUrl: string, chainId: number, vars: Record<string, string>): string {
  const env = { ...process.env, PATH: `${FOUNDRY_BIN}:${process.env.PATH}`, PRIVATE_KEY: KEYS.deployer, ...vars }
  const res = spawnSync(join(FOUNDRY_BIN, 'forge'), ['script', `script/Deploy.s.sol:${SCRIPT[kind]}`, '--rpc-url', rpcUrl, '--broadcast'], {
    cwd: CONTRACTS,
    env,
    encoding: 'utf8',
    timeout: 300_000,
  })
  if (res.error) throw new Error(`forge tidak bisa dijalankan (${res.error.message}); Foundry terpasang di ${FOUNDRY_BIN}?`)
  if (res.status !== 0) throw new Error(`forge script ${SCRIPT[kind]} gagal:\n${res.stdout}\n${res.stderr}`)
  const { file } = deploymentPaths(kind, chainId)
  if (!existsSync(file)) throw new Error(`forge script ${SCRIPT[kind]} tidak menulis ${file}`)
  return file
}
