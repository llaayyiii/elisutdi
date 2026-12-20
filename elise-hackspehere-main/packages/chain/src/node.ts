// Node-only helpers (filesystem). Services import this; browsers use the plain index.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ConsortiumDeployment, PublicDeployment } from './index.ts'
import { type PublicNetwork, parsePublicNetwork } from './public-network.ts'
import { type PinnedValidator, parseValidators } from './validators.ts'

export const readConsortium = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as ConsortiumDeployment

/** A public deployment file of either shape (see `parsePublicNetwork`), as the `{chainId, council, anchorRegistry}` services use. */
export const readPublic = (path: string): PublicDeployment => readPublicNetwork(path).deployment

/** A public deployment file of either shape, with the network's name, RPC and explorer when the file names them. */
export function readPublicNetwork(path: string): PublicNetwork {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new Error(`deployment chain publik ${path} tidak terbaca: ${(e as Error).message}`)
  }
  return parsePublicNetwork(raw)
}

/** docs/deployments: the remote public deployments of this repository (addresses and roles only, never keys). */
export const DEPLOYMENTS_DIR = fileURLToPath(new URL('../../../docs/deployments/', import.meta.url))

/** docs/deployments/<name>.json for a known network name ("base-sepolia"); throws listing the known ones. */
export function publicNetworkFile(name: string): string {
  const file = `${DEPLOYMENTS_DIR}${name}.json`
  if (/^[a-z0-9-]+$/.test(name) && existsSync(file)) return file
  const known = existsSync(DEPLOYMENTS_DIR)
    ? readdirSync(DEPLOYMENTS_DIR)
        .filter(f => f.endsWith('.json'))
        .map(f => f.slice(0, -5))
    : []
  throw new Error(`jaringan publik "${name}" tidak dikenal; pilih salah satu: ${known.join(', ') || '(belum ada di docs/deployments)'}`)
}

/** docs/deployments/consortium/validators.json: the validator set of the deployed consortium, with names. */
export const CONSORTIUM_VALIDATORS_FILE = `${DEPLOYMENTS_DIR}consortium/validators.json`

/** A validator file (see `parseValidators`); `chainId`, when the file names one, must match. */
export function readValidators(path: string, chainId?: number): PinnedValidator[] {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new Error(`daftar validator ${path} tidak terbaca: ${(e as Error).message}`)
  }
  const fileChain = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { chainId?: unknown }).chainId : undefined
  if (chainId !== undefined && typeof fileChain === 'number' && fileChain !== chainId)
    throw new Error(`daftar validator ${path} untuk chain ${fileChain}, bukan ${chainId}`)
  return parseValidators(raw)
}
