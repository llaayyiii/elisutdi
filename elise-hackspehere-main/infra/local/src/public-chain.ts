// The public chain of a `pnpm demo` run: the launcher's own anvil (default), or an existing remote deployment such as
// Base Sepolia (`--public base-sepolia`, or `--public-rpc` + `--public-deployment`). A remote chain is never deployed
// to or reset; anchoring-job gets the anchorer key from the launcher's environment (ANCHORER_KEY), never from a file.
import { anchorRegistryAbi, type PublicNetwork } from '@elise/chain'
import { publicNetworkFile, readPublicNetwork } from '@elise/chain/node'
import { createPublicClient, formatEther, type Hex, http, keccak256, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

export type RemotePublic = {
  /** "base-sepolia", or "publik" for a file given by path; names the launcher's data dir */
  slug: string
  /** the deployment file the services read */
  file: string
  network: PublicNetwork
  rpcUrl: string
  /** from env ANCHORER_KEY; only ever handed to anchoring-job's environment */
  anchorKey: Hex
  anchorer: Hex
}

/** Seconds between anchoring rounds: `--anchor-interval`, else 30 locally and 300 on a remote chain (gas per anchor). */
export function anchorIntervalSec(remote: boolean, flag?: string): number {
  if (flag === undefined || flag === '') return remote ? 300 : 30
  const n = Number(flag)
  if (!Number.isFinite(n) || n < 0) throw new Error(`--anchor-interval ${flag}: isi jumlah detik (0 = hanya anchor saat diminta)`)
  return n
}

/**
 * Which public chain the flags pick. Null = the local anvil. Throws an Indonesian message for a missing or malformed
 * ANCHORER_KEY (without ever echoing it), an unknown network, or a deployment without an RPC.
 */
export function resolvePublic(
  flags: { public?: string; publicRpc?: string; publicDeployment?: string },
  env: Record<string, string | undefined>,
): RemotePublic | null {
  const name = flags.public?.trim()
  const fileFlag = flags.publicDeployment?.trim()
  if (!name && !fileFlag && !flags.publicRpc?.trim()) return null
  if (name && fileFlag) throw new Error('pilih salah satu: --public <jaringan> atau --public-deployment <file>')
  if (!name && !fileFlag) throw new Error('--public-rpc butuh --public-deployment <file> (atau pakai --public base-sepolia)')
  const file = name ? publicNetworkFile(name) : (fileFlag as string)
  const network = readPublicNetwork(file)
  const rpcUrl = flags.publicRpc?.trim() || network.rpcUrl
  if (!rpcUrl) throw new Error(`${file} tidak menyebut RPC; tambahkan --public-rpc <url>`)
  const raw = env.ANCHORER_KEY?.trim()
  if (!raw)
    throw new Error(
      `ANCHORER_KEY belum di-set. Anchoring ke ${network.name ?? `chain ${network.chainId}`} butuh kunci pemegang peran ANCHORER, ` +
        'diberikan lewat env (mis. `ANCHORER_KEY=… pnpm demo -- --public base-sepolia`, atau dimuat dari file env di luar repo). ' +
        'Jangan simpan kunci di repo.',
    )
  const key = (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error('ANCHORER_KEY bukan kunci privat (32 byte hex)')
  const anchorer = privateKeyToAccount(key).address
  if (network.anchorer && network.anchorer.toLowerCase() !== anchorer.toLowerCase())
    throw new Error(`ANCHORER_KEY milik ${anchorer}, bukan anchorer ${network.anchorer} yang tercatat di ${file}`)
  return { slug: name ?? 'publik', file, network, rpcUrl, anchorKey: key, anchorer }
}

export const ANCHORER_ROLE = keccak256(toHex('ANCHORER'))

/** Below this the launcher warns: roughly a few hundred anchors on Base Sepolia at today's fees. */
export const LOW_BALANCE_WEI = 10n ** 15n // 0.001 ETH

/**
 * Checks the remote chain before anything starts: the RPC serves the file's chain, AnchorRegistry is deployed, the
 * key holds ANCHORER. Returns the anchorer's balance and the registry's latest anchored consortium block (reads only).
 */
export async function checkRemote(r: RemotePublic) {
  const client = createPublicClient({ transport: http(r.rpcUrl, { retryCount: 3, timeout: 20_000 }) })
  const where = r.network.name ?? `chain ${r.network.chainId}`
  const chainId = await client.getChainId().catch(e => {
    throw new Error(`RPC ${r.rpcUrl} (${where}) tidak menjawab: ${(e as Error).message.split('\n')[0]}`)
  })
  if (chainId !== r.network.chainId) throw new Error(`RPC ${r.rpcUrl} melayani chain ${chainId}, bukan ${r.network.chainId} (${where})`)
  const registry = { address: r.network.deployment.anchorRegistry, abi: anchorRegistryAbi } as const
  const code = await client.getCode({ address: registry.address })
  if (!code || code === '0x') throw new Error(`AnchorRegistry ${registry.address} tidak ada di ${where}`)
  const [isAnchorer, [latestBlock, latestHash], balance] = await Promise.all([
    client.readContract({ ...registry, functionName: 'hasRole', args: [ANCHORER_ROLE, r.anchorer] }),
    client.readContract({ ...registry, functionName: 'latest' }),
    client.getBalance({ address: r.anchorer }),
  ])
  if (!isAnchorer) throw new Error(`${r.anchorer} tidak memegang peran ANCHORER di AnchorRegistry ${registry.address} (${where})`)
  return { balance, balanceEth: formatEther(balance), latestBlock, latestHash: latestHash as Hex, low: balance < LOW_BALANCE_WEI }
}
