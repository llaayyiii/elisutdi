// The public anchor of the consortium, read-only: which consortium block was last copied to the public chain
// (Base Sepolia, or the demo's local anvil), when, and in which transaction. Everything here is public; no keys.
import { readFileSync } from 'node:fs'
import { anchorRegistryAbi, connect, findAnchorTx, parsePublicNetwork } from '@elise/chain'
import { consortium } from './chain.ts'
import { config } from './config.ts'

export type AnchoringView =
  | { ok: false; error: string }
  | {
      ok: true
      /** "Base Sepolia", or null for an unnamed (local) public chain */
      name: string | null
      chainId: number
      registry: `0x${string}`
      registryUrl: string | null
      latestAnchored: number
      anchoredAt: number | null
      txHash: `0x${string}` | null
      txUrl: string | null
      publicBlock: number | null
      blockUrl: string | null
      consortiumHead: number | null
    }

/** Null when the portal has no public chain configured (PUBLIC_RPC_URL). */
export async function anchoringView(): Promise<AnchoringView | null> {
  const pc = config().publicChain
  if (!pc) return null
  try {
    const net = parsePublicNetwork(JSON.parse(readFileSync(pc.deployment, 'utf8')))
    if (net.chainId !== pc.chainId) return { ok: false, error: `deployment chain publik untuk chain ${net.chainId}, bukan ${pc.chainId}` }
    const registry = net.deployment.anchorRegistry
    const { client } = connect(pc.rpcUrl, pc.chainId)
    const reg = { address: registry, abi: anchorRegistryAbi } as const
    const [latestBlock] = await client.readContract({ ...reg, functionName: 'latest' })
    const anchoredAt = latestBlock > 0n ? Number(await client.readContract({ ...reg, functionName: 'anchoredAt', args: [latestBlock] })) : 0
    const [tx, head] = await Promise.all([
      anchoredAt ? findAnchorTx(client, registry, latestBlock, anchoredAt) : Promise.resolve(null),
      consortium()
        ?.conn.client.getBlockNumber()
        .then(Number)
        .catch(() => null) ?? Promise.resolve(null),
    ])
    const explorer = pc.explorer ?? net.explorer
    return {
      ok: true,
      name: pc.name ?? net.name,
      chainId: pc.chainId,
      registry,
      registryUrl: explorer ? `${explorer}/address/${registry}` : null,
      latestAnchored: Number(latestBlock),
      anchoredAt: anchoredAt || null,
      txHash: tx?.txHash ?? null,
      txUrl: tx && explorer ? `${explorer}/tx/${tx.txHash}` : null,
      publicBlock: tx?.publicBlock ?? null,
      blockUrl: tx && explorer ? `${explorer}/block/${tx.publicBlock}` : null,
      consortiumHead: head,
    }
  } catch (e) {
    return { ok: false, error: `Jaringan publik tidak bisa dibaca: ${(e as Error).message.split('\n')[0]}` }
  }
}
