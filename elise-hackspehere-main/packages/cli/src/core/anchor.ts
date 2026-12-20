// Reading the public-chain anchor registry and proving consortium storage against it. Pure (network-only) helpers.
import { anchorRegistryAbi } from '@elise/chain'
import { proveAnchoredStorage } from '@elise/stateproof'
import { decodeFunctionResult, encodeFunctionData, type Hex, isAddress } from 'viem'
import { type CliConfig, loadCliConfig } from '../config.ts'

async function rpcCall<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`)
  const body = (await res.json()) as { result?: T; error?: { message?: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'RPC error'}`)
  if (body.result === undefined || body.result === null) throw new Error(`${method}: empty result`)
  return body.result
}

export interface AnchorStatus {
  publicRpc: string
  anchorAddress: Hex
  /** latest consortium block number recorded on the public chain */
  blockNumber: bigint
  /** the anchored consortium block hash */
  blockHash: Hex
}

/** Read the latest anchored consortium block from the AnchorRegistry on the public chain (e.g. Base Sepolia). */
export async function readAnchorStatus(config: CliConfig = loadCliConfig()): Promise<AnchorStatus> {
  const anchorAddress = config.anchorAddress as Hex
  const data = encodeFunctionData({ abi: anchorRegistryAbi, functionName: 'latest' })
  const out = await rpcCall<Hex>(config.publicRpc, 'eth_call', [{ to: anchorAddress, data }, 'latest'])
  const [blockNumber, blockHash] = decodeFunctionResult({ abi: anchorRegistryAbi, functionName: 'latest', data: out })
  return { publicRpc: config.publicRpc, anchorAddress, blockNumber, blockHash }
}

export type AnchorProofResult =
  | { ok: true; blockNumber: bigint; blockHash: Hex; timestamp: number; values: Hex[] }
  | { ok: false; reason: string }

/**
 * Prove a consortium contract's storage slot against the anchored block header using eth_getProof
 * (Merkle-Patricia trie proof). The consortium RPC is not trusted; only the anchored block hash is.
 */
export async function proveAnchoredSlot(contract: string, slot: string, config: CliConfig = loadCliConfig()): Promise<AnchorProofResult> {
  if (!isAddress(contract)) {
    throw new Error(`Invalid consortium contract address: "${contract}"`)
  }
  const result = await proveAnchoredStorage({
    consortiumRpc: config.consortiumRpc,
    publicRpc: config.publicRpc,
    anchorRegistry: config.anchorAddress as Hex,
    contract,
    slots: [slot as Hex],
  })
  if (!result.ok) {
    return { ok: false, reason: result.reason }
  }
  return { ok: true, blockNumber: result.blockNumber, blockHash: result.blockHash, timestamp: result.timestamp, values: result.values }
}
