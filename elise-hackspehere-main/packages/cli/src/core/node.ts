// Network connectivity probes for the Besu QBFT consortium and the public anchoring chain. Pure (network-only).
import { type CliConfig, loadCliConfig } from '../config.ts'

async function rpcCall<T>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`)
  const body = (await res.json()) as { result?: T; error?: { message?: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'RPC error'}`)
  if (body.result === undefined || body.result === null) throw new Error(`${method}: empty result`)
  return body.result
}

export interface EndpointStatus {
  endpoint: string
  online: boolean
  chainId?: number
  head?: number
  peers?: number
  /** number of QBFT validators, when the endpoint exposes it */
  validators?: number
  error?: string
}

export interface NetworkStatus {
  consortium: EndpointStatus
  public: EndpointStatus
}

/** Probe the Besu QBFT consortium endpoint for head block, peers, chain id, and validator count. */
export async function consortiumStatus(config: CliConfig = loadCliConfig()): Promise<EndpointStatus> {
  const endpoint = config.consortiumRpc
  try {
    const [headHex, peerHex, chainIdHex] = await Promise.all([
      rpcCall<string>(endpoint, 'eth_blockNumber'),
      rpcCall<string>(endpoint, 'net_peerCount'),
      rpcCall<string>(endpoint, 'eth_chainId'),
    ])
    const status: EndpointStatus = {
      endpoint,
      online: true,
      chainId: Number.parseInt(chainIdHex, 16),
      head: Number.parseInt(headHex, 16),
      peers: Number.parseInt(peerHex, 16),
    }
    try {
      const vals = await rpcCall<string[]>(endpoint, 'qbft_getValidatorsByBlockNumber', ['latest'])
      status.validators = vals.length
    } catch {
      // Not a standard QBFT method in some dev modes.
    }
    return status
  } catch (err) {
    return { endpoint, online: false, error: (err as Error).message }
  }
}

/** Probe the public anchoring endpoint (e.g. Base Sepolia) for head block and chain id. */
export async function publicStatus(config: CliConfig = loadCliConfig()): Promise<EndpointStatus> {
  const endpoint = config.publicRpc
  try {
    const [headHex, chainIdHex] = await Promise.all([
      rpcCall<string>(endpoint, 'eth_blockNumber'),
      rpcCall<string>(endpoint, 'eth_chainId'),
    ])
    return { endpoint, online: true, chainId: Number.parseInt(chainIdHex, 16), head: Number.parseInt(headHex, 16) }
  } catch (err) {
    return { endpoint, online: false, error: (err as Error).message }
  }
}

/** Probe both networks and return their combined status. */
export async function networkStatus(config: CliConfig = loadCliConfig()): Promise<NetworkStatus> {
  const [consortium, publicNet] = await Promise.all([consortiumStatus(config), publicStatus(config)])
  return { consortium, public: publicNet }
}
