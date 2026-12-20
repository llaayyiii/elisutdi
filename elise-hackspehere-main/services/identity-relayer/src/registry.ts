// EthereumDIDRegistry as the relayer sees it: the reads it needs to check a student's signature (owner, nonce), the two
// relayed writes, and the history of an identity's attributes, walked the way did:ethr resolvers do (from
// `changed[identity]` back through each event's `previousChange`).
import { type Connection, ethereumDIDRegistryAbi, send } from '@elise/chain'
import { type Account, getAbiItem, type Hex, isAddressEqual } from 'viem'

export type AttributeEvent = {
  name: Hex
  value: Hex
  /** unix seconds; 0 = revoked */
  validTo: number
  blockNumber: number
  logIndex: number
  txHash: Hex
  /** who sent the transaction (the relayer, or the owner directly) */
  sender: Hex
}

/** What the relayer needs from the chain; tests pass their own. */
export type Registry = {
  address: Hex
  chainId: number
  ownerOf(identity: Hex): Promise<Hex>
  nonceOf(owner: Hex): Promise<bigint>
  setAttributeSigned(a: { identity: Hex; v: number; r: Hex; s: Hex; name: Hex; value: Hex; validity: bigint }): Promise<Hex>
  revokeAttributeSigned(a: { identity: Hex; v: number; r: Hex; s: Hex; name: Hex; value: Hex }): Promise<Hex>
  /** every attribute event of `identity`, oldest first */
  attributes(identity: Hex): Promise<AttributeEvent[]>
}

const ATTRIBUTE = getAbiItem({ abi: ethereumDIDRegistryAbi, name: 'DIDAttributeChanged' })
const OWNER = getAbiItem({ abi: ethereumDIDRegistryAbi, name: 'DIDOwnerChanged' })

export function chainRegistry(conn: Connection, account: Account, address: Hex): Registry {
  const reg = { address, abi: ethereumDIDRegistryAbi } as const
  const client = conn.client
  return {
    address,
    chainId: conn.chain.id,
    ownerOf: identity => client.readContract({ ...reg, functionName: 'identityOwner', args: [identity] }),
    nonceOf: owner => client.readContract({ ...reg, functionName: 'nonce', args: [owner] }),
    async setAttributeSigned(a) {
      const { hash } = await send(conn, account, {
        ...reg,
        functionName: 'setAttributeSigned',
        args: [a.identity, a.v, a.r, a.s, a.name, a.value, a.validity],
      })
      return hash
    },
    async revokeAttributeSigned(a) {
      const { hash } = await send(conn, account, {
        ...reg,
        functionName: 'revokeAttributeSigned',
        args: [a.identity, a.v, a.r, a.s, a.name, a.value],
      })
      return hash
    },
    async attributes(identity) {
      const out: AttributeEvent[] = []
      let block = await client.readContract({ ...reg, functionName: 'changed', args: [identity] })
      for (let hops = 0; block > 0n && hops < 1000; hops++) {
        const range = { address, args: { identity }, fromBlock: block, toBlock: block } as const
        const [attrs, owners] = await Promise.all([
          client.getLogs({ ...range, event: ATTRIBUTE }),
          client.getLogs({ ...range, event: OWNER }),
        ])
        for (const l of attrs)
          out.push({
            name: l.args.name as Hex,
            value: l.args.value as Hex,
            validTo: Number(l.args.validTo),
            blockNumber: Number(l.blockNumber),
            logIndex: l.logIndex,
            txHash: l.transactionHash,
            sender: '0x' as Hex,
          })
        // the oldest earlier block any of these events points back to (bigints, so no Math.min)
        let next = 0n
        for (const l of [...attrs, ...owners]) {
          const p = l.args.previousChange as bigint
          if (p < block && (next === 0n || p < next)) next = p
        }
        block = next
      }
      out.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex)
      const senders = new Map<Hex, Hex>()
      for (const h of new Set(out.map(e => e.txHash))) senders.set(h, (await client.getTransaction({ hash: h })).from)
      return out.map(e => ({ ...e, sender: senders.get(e.txHash) as Hex }))
    },
  }
}

export const sameAddress = (a: string, b: string) => isAddressEqual(a as Hex, b as Hex)
