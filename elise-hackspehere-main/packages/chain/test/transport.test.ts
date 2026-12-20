import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createPublicClient } from 'viem'
import { rpcTransport } from '../src/index.ts'

const BLOCK = {
  number: '0x7',
  hash: `0x${'11'.repeat(32)}`,
  parentHash: `0x${'22'.repeat(32)}`,
  timestamp: '0x64',
  transactions: [],
  logsBloom: `0x${'00'.repeat(256)}`,
  difficulty: '0x1',
  gasLimit: '0x1',
  gasUsed: '0x0',
  miner: `0x${'00'.repeat(20)}`,
  extraData: '0x',
  nonce: '0x0000000000000000',
  baseFeePerGas: '0x1',
}

/** A JSON-RPC stub that answers null for the first `nulls` eth_getBlockByNumber calls (as Besu briefly does). */
async function stub(nulls: number) {
  const calls: unknown[][] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', c => {
      body += c
    })
    req.on('end', () => {
      const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: unknown[] }
      if (method === 'eth_getBlockByNumber') calls.push(params)
      const result = method === 'eth_getBlockByNumber' && calls.length > nulls ? BLOCK : null
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url, calls, close: () => new Promise(r => server.close(r)) }
}

test('rpcTransport asks again when the head block briefly answers null', async () => {
  const s = await stub(3)
  try {
    const client = createPublicClient({ transport: rpcTransport(s.url) })
    const block = await client.getBlock()
    assert.equal(block.number, 7n)
    assert.equal(s.calls.length, 4)
  } finally {
    await s.close()
  }
})

test('rpcTransport returns null for an explicit block number at once', async () => {
  const s = await stub(100)
  try {
    const client = createPublicClient({ transport: rpcTransport(s.url) })
    await assert.rejects(client.getBlock({ blockNumber: 9n }), /could not be found/)
    assert.equal(s.calls.length, 1)
  } finally {
    await s.close()
  }
})
