import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PublicClient } from 'viem'
import { findAnchorTx, parsePublicNetwork } from '../src/index.ts'
import { publicNetworkFile, readPublic, readPublicNetwork } from '../src/node.ts'

const REG = '0x93b2CCBb4ecf21f8104efe8801265794a7BCC7d1'
const COUNCIL = '0x2bA3B425b8C7511d8a0e610f7BC93489D553afDD'

test('docs/deployments/base-sepolia.json: name, RPC, explorer, contracts, anchorer', () => {
  const n = readPublicNetwork(publicNetworkFile('base-sepolia'))
  assert.equal(n.name, 'Base Sepolia')
  assert.equal(n.chainId, 84532)
  assert.equal(n.rpcUrl, 'https://sepolia.base.org')
  assert.equal(n.explorer, 'https://sepolia.basescan.org')
  assert.deepEqual(n.deployment, { chainId: 84532, council: COUNCIL, anchorRegistry: REG })
  assert.equal(n.anchorer, '0x5f480653994f40023760Ca09F1ECF19adDa49DB6')
  // services read either shape as the plain {chainId, council, anchorRegistry}
  assert.deepEqual(readPublic(publicNetworkFile('base-sepolia')), n.deployment)
})

test('DeployPublic output: no name, RPC or explorer (a local anvil also uses chain 84532)', () => {
  const n = parsePublicNetwork({ chainId: 84532, council: COUNCIL, anchorRegistry: REG })
  assert.deepEqual([n.name, n.rpcUrl, n.explorer, n.anchorer], [null, null, null, null])
  assert.equal(n.deployment.anchorRegistry, REG)
})

test('an explicit explorer wins; bad files name their missing fields', () => {
  const n = parsePublicNetwork({
    network: 'Contoh',
    chainId: 7,
    rpc: 'https://rpc.example/',
    explorer: 'https://scan.example/',
    contracts: { AnchorRegistry: REG, GovernanceCouncil: COUNCIL },
  })
  assert.deepEqual([n.rpcUrl, n.explorer], ['https://rpc.example', 'https://scan.example'])
  assert.equal(
    parsePublicNetwork({ network: 'X', chainId: 7, rpc: 'https://r', contracts: { AnchorRegistry: REG, GovernanceCouncil: COUNCIL } })
      .explorer,
    null,
  )
  assert.throws(() => parsePublicNetwork({ chainId: 0, anchorRegistry: 'x' }), /chainId, anchorRegistry, council/)
  assert.throws(() => parsePublicNetwork({ chainId: 1, contracts: { AnchorRegistry: REG, GovernanceCouncil: COUNCIL } }), /rpc/)
  assert.throws(() => publicNetworkFile('tidak-ada'), /base-sepolia/)
  assert.throws(() => publicNetworkFile('../etc'), /tidak dikenal/)
})

test('findAnchorTx: estimates the public block from anchoredAt and searches a narrow window', async () => {
  const head = { number: 10_000n, timestamp: 1_000_000n }
  const queries: { fromBlock: bigint; toBlock: bigint; args: unknown }[] = []
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber?: bigint }) =>
      blockNumber === undefined ? head : { number: blockNumber, timestamp: head.timestamp - (head.number - blockNumber) * 2n },
    getContractEvents: async (q: { fromBlock: bigint; toBlock: bigint; args: unknown }) => {
      queries.push(q)
      return q.fromBlock <= 9_000n && 9_000n <= q.toBlock ? [{ transactionHash: `0x${'ab'.repeat(32)}`, blockNumber: 9_000n }] : []
    },
  } as unknown as PublicClient
  // anchored 2000 s ago at 2 s per block → around block 9000
  const found = await findAnchorTx(client, REG, 42n, 1_000_000 - 2000)
  assert.deepEqual(found, { txHash: `0x${'ab'.repeat(32)}`, publicBlock: 9000 })
  assert.equal(queries.length, 1)
  assert.ok(queries[0] && queries[0].toBlock - queries[0].fromBlock < 200n, 'within the 200-block limit of sepolia.base.org')
  assert.deepEqual(queries[0]?.args, { blockNumber: 42n })
  // estimate off by 250 blocks (slower blocks than the average): found in the next window
  queries.length = 0
  assert.equal((await findAnchorTx(client, REG, 42n, 1_000_000 - 2500))?.publicBlock, 9000)
  assert.equal(queries.length, 3)
  assert.ok(queries.every(q => q.toBlock - q.fromBlock < 200n))
  assert.equal(await findAnchorTx(client, REG, 42n, 0), null, 'never anchored')
  const refusing = { getBlock: async () => head, getContractEvents: async () => Promise.reject(new Error('range too wide')) }
  assert.equal(await findAnchorTx(refusing as unknown as PublicClient, REG, 42n, 999_000), null, 'a refusing RPC is not an error')
})
