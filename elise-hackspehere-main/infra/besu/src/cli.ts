// pnpm besu:init | besu:up | besu:down | besu:reset | besu:status
//
//   init [--chain-id 902026] [--block-period 2]   (re)write network/ (genesis + validator keys) and .env; deterministic
//   up                                             start the four validators (init first if network/ is missing), wait for blocks
//   down                                           stop them; the chain stays in the Docker volumes
//   reset                                          stop, delete the volumes, start again from the genesis block
//   status                                         containers, head block, peers
import { parseArgs } from 'node:util'
import { compose, destroy, down, rpc, rpcUrlOf, up, writeDotEnv } from './compose.ts'
import { DEFAULTS, NETWORK_DIR, validators, writeNetwork } from './network.ts'

const [cmd, ...rest] = process.argv.slice(2).filter(a => a !== '--')
const { values: opts } = parseArgs({
  args: rest,
  options: {
    'chain-id': { type: 'string', default: String(DEFAULTS.chainId) },
    'block-period': { type: 'string', default: String(DEFAULTS.blockPeriodSec) },
  },
})

async function status() {
  compose(['ps'])
  const url = rpcUrlOf()
  try {
    const [head, peers, chainId, vals] = await Promise.all([
      rpc<string>(url, 'eth_blockNumber'),
      rpc<string>(url, 'net_peerCount'),
      rpc<string>(url, 'eth_chainId'),
      rpc<string[]>(url, 'qbft_getValidatorsByBlockNumber', ['latest']),
    ])
    console.log(`\nRPC ${url}: chain ${Number(chainId)}, blok #${Number(head)}, ${Number(peers)} peer, ${vals.length} validator`)
  } catch (e) {
    console.log(`\nRPC ${url} tidak menjawab (${(e as Error).message})`)
  }
}

async function main() {
  switch (cmd) {
    case 'init': {
      const n = writeNetwork({ chainId: Number(opts['chain-id']), blockPeriodSec: Number(opts['block-period']) })
      writeDotEnv()
      console.log(`network/ ditulis (${NETWORK_DIR}): chain ${n.chainId}, blok tiap ${n.blockPeriodSec} dtk`)
      for (const v of validators()) console.log(`  ${v.id.padEnd(9)} ${v.address}  ${v.name}`)
      console.log('Genesis yang sudah dipakai jaringan tidak bisa diganti: setelah init ulang, jalankan pnpm besu:reset.')
      return
    }
    case 'up': {
      const { chainId, head } = await up()
      console.log(`Besu QBFT siap di ${rpcUrlOf()} (chain ${chainId}, blok #${head}); failover http://127.0.0.1:${DEFAULTS.rpcPort2}`)
      return
    }
    case 'down':
      down()
      console.log('Node dihentikan; chain tetap tersimpan di volume Docker (pnpm besu:up melanjutkan).')
      return
    case 'reset': {
      destroy()
      const { chainId, head } = await up()
      console.log(`Chain dihapus dan dimulai lagi dari genesis: ${rpcUrlOf()} (chain ${chainId}, blok #${head})`)
      return
    }
    case 'status':
      return status()
    default:
      console.error('pakai: besu:init | besu:up | besu:down | besu:reset | besu:status')
      process.exit(2)
  }
}

main().catch(e => {
  console.error(`Gagal: ${(e as Error).message}`)
  process.exit(1)
})
