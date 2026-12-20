// Writes test/fixture.json from a throwaway anvil: an AnchorRegistry with a few dozen anchors (so its storage
// trie has several levels), the block header that contains them, eth_getProof for one filled and one empty slot,
// an exclusion proof for an account that does not exist, exclusion proofs for DiplomaSBT token #1's slots and for StudentCardRegistry card #1's slots. Run when the header format changes (new fork fields).
//   pnpm --filter @elise/stateproof fixture      (needs Foundry in ~/.foundry/bin and `forge build` output)
//
// With --besu <rpc-url> it writes test/fixture-besu.json from a running Besu QBFT network instead (pnpm besu:up),
// using dev account #9, which no party of the demo uses: same contents, a header whose extraData carries real commit
// seals, so the QBFT hash rule is tested against Besu itself.
//   pnpm --filter @elise/stateproof fixture -- --besu http://127.0.0.1:4730
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { anchorRegistryAbi, chainFor } from '@elise/chain'
import { createPublicClient, createWalletClient, type Hex, http, keccak256, numberToHex, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { cardSlots, credentialSlots } from '../src/index.ts'

const RESERVED = new Set([3000, 3100, 8546, 8577, 18545, 18546])
const { values: opts } = parseArgs({ args: process.argv.slice(2).filter(a => a !== '--'), options: { besu: { type: 'string' } } })
const KEY = opts.besu
  ? '0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6' // dev key #9
  : '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' // anvil dev key #0

async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
    if (!RESERVED.has(port)) return port
  }
}

async function rpc<T>(url: string, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await res.json()) as { result: T; error?: { message: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result
}

const port = opts.besu ? 0 : await freePort()
const url = opts.besu ?? `http://127.0.0.1:${port}`
const anvil = opts.besu
  ? undefined
  : spawn(join(homedir(), '.foundry', 'bin', 'anvil'), ['--host', '127.0.0.1', '--port', String(port), '--chain-id', '31337'], {
      stdio: 'ignore',
    })
try {
  for (let i = 0; ; i++) {
    if (
      await rpc(url, 'eth_chainId', []).then(
        () => true,
        () => false,
      )
    )
      break
    if (i > 100) throw new Error(opts.besu ? `Besu di ${url} tidak menjawab` : 'anvil tidak bisa dijalankan')
    await new Promise(r => setTimeout(r, 100))
  }
  const chainId = Number(await rpc<Hex>(url, 'eth_chainId', []))
  const chain = chainFor(chainId, url)
  const account = privateKeyToAccount(KEY)
  const client = createPublicClient({ chain, transport: http(url), pollingInterval: 50 })
  const wallet = createWalletClient({ account, chain, transport: http(url) })
  const artifact = JSON.parse(
    readFileSync(new URL('../../../contracts/out/AnchorRegistry.sol/AnchorRegistry.json', import.meta.url), 'utf8'),
  )
  const deployHash = await wallet.deployContract({
    abi: anchorRegistryAbi,
    bytecode: artifact.bytecode.object as Hex,
    args: [account.address, account.address],
  })
  const contract = (await client.waitForTransactionReceipt({ hash: deployHash })).contractAddress as Hex
  for (let n = 1n; n <= 24n; n++) {
    const hash = await wallet.writeContract({
      address: contract,
      abi: anchorRegistryAbi,
      functionName: 'anchor',
      args: [n * 10n, keccak256(toHex(`blok ${n}`))],
    })
    await client.waitForTransactionReceipt({ hash })
  }
  const block = numberToHex(await client.getBlockNumber())
  const header = await rpc<Record<string, unknown>>(url, 'eth_getBlockByNumber', [block, false])
  const { transactions: _t, uncles: _u, size: _s, totalDifficulty: _d, withdrawals: _w, ...fields } = header
  const latestSlot = numberToHex(3, { size: 32 }) // AnchorRegistry.latestBlock
  const emptySlot = numberToHex(0x63, { size: 32 })
  const slots = [latestSlot, emptySlot]
  const expected = await Promise.all(slots.map(s => rpc<Hex>(url, 'eth_getStorageAt', [contract, s, block])))
  const proof = await rpc(url, 'eth_getProof', [contract, slots, block])
  const missing = '0x000000000000000000000000000000000000dEaD'
  const missingAccount = await rpc(url, 'eth_getProof', [missing, [numberToHex(0, { size: 32 })], block])
  const credentialProof = await rpc(url, 'eth_getProof', [contract, Object.values(credentialSlots(1n)), block])
  const cardProof = await rpc(url, 'eth_getProof', [contract, Object.values(cardSlots(1n)), block])
  const version = await rpc<string>(url, 'web3_clientVersion', [])
  const fixture = {
    note: `${version}, block ${BigInt(block)}: AnchorRegistry after 24 anchors. Written by scripts/capture-fixture.ts${opts.besu ? ' --besu' : ''}.`,
    header: fields,
    contract,
    slots,
    expected,
    proof,
    missingAccount,
    credentialProof,
    cardProof,
  }
  const out = opts.besu ? 'fixture-besu.json' : 'fixture.json'
  writeFileSync(new URL(`../test/${out}`, import.meta.url), `${JSON.stringify(fixture, null, 1)}\n`)
  console.log(`test/${out} ditulis (blok ${BigInt(block)}, ${version})`)
} finally {
  anvil?.kill('SIGKILL')
}
