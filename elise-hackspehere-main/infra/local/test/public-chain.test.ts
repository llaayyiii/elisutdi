// Unit tests of the launcher's public-chain choice (no processes, no network).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorIntervalSec, resolvePublic } from '../src/public-chain.ts'

// anvil dev account #4 (the local demo's anchorer); never a real key
const DEV_KEY = '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a'

test('anchor interval: 30 s locally, 300 s on a remote chain, --anchor-interval wins', () => {
  assert.equal(anchorIntervalSec(false), 30)
  assert.equal(anchorIntervalSec(true), 300)
  assert.equal(anchorIntervalSec(true, '600'), 600)
  assert.equal(anchorIntervalSec(true, '0'), 0)
  assert.throws(() => anchorIntervalSec(true, 'sering'), /--anchor-interval/)
})

test('no public flags: the local anvil', () => {
  assert.equal(resolvePublic({}, { ANCHORER_KEY: DEV_KEY }), null)
})

test('--public base-sepolia: deployment file, RPC from it, key only from ANCHORER_KEY (never echoed)', () => {
  assert.throws(() => resolvePublic({ public: 'base-sepolia' }, {}), /ANCHORER_KEY belum di-set.*Base Sepolia/)
  assert.throws(
    () => resolvePublic({ public: 'base-sepolia' }, { ANCHORER_KEY: 'rahasia-yang-salah' }),
    e => /bukan kunci privat/.test((e as Error).message) && !(e as Error).message.includes('rahasia-yang-salah'),
  )
  // a well-formed key that is not the anchorer the file names
  assert.throws(
    () => resolvePublic({ public: 'base-sepolia' }, { ANCHORER_KEY: DEV_KEY }),
    e => /bukan anchorer 0x5f480653994f40023760Ca09F1ECF19adDa49DB6/.test((e as Error).message) && !(e as Error).message.includes(DEV_KEY),
  )
  assert.throws(() => resolvePublic({ public: 'mainnet-palsu' }, { ANCHORER_KEY: DEV_KEY }), /tidak dikenal/)
  assert.throws(() => resolvePublic({ public: 'base-sepolia', publicDeployment: 'x.json' }, {}), /pilih salah satu/)
  assert.throws(() => resolvePublic({ publicRpc: 'https://rpc.example' }, {}), /--public-deployment/)
})

test('--public-rpc + --public-deployment: a DeployPublic file of any network', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'elise-public-'))
  try {
    const file = join(dir, 'public-11155111.json')
    writeFileSync(
      file,
      JSON.stringify({
        chainId: 11155111,
        council: '0x0000000000000000000000000000000000000c01',
        anchorRegistry: '0x00000000000000000000000000000000000000a1',
      }),
    )
    assert.throws(() => resolvePublic({ publicDeployment: file }, { ANCHORER_KEY: DEV_KEY }), /tidak menyebut RPC/)
    const r = resolvePublic({ publicDeployment: file, publicRpc: 'https://rpc.example' }, { ANCHORER_KEY: DEV_KEY.slice(2) })
    assert.ok(r)
    assert.equal(r.rpcUrl, 'https://rpc.example')
    assert.equal(r.slug, 'publik')
    assert.equal(r.network.chainId, 11155111)
    assert.equal(r.anchorer, '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65')
    assert.equal(r.anchorKey, DEV_KEY, '0x added')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
