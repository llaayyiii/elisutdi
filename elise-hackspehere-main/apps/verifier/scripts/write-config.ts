// Writes config.json for the verifier from contracts/deployments/*.json.
//
//   node scripts/write-config.ts --consortium-rpc https://rpc.konsorsium.example --public-rpc https://sepolia.base.org \
//     [--consortium ../../contracts/deployments/consortium-<id>.json] [--public ../../contracts/deployments/public-<id>.json | base-sepolia] \
//     [--names nama-prodi.json] [--explain-url https://ai.example] [--validators <file> | --no-validators] [--out public/config.json]
//
// Without --consortium/--public the single consortium-*.json / public-*.json in contracts/deployments is used.
// --names maps a program code to {campus, prodi}; otherwise names are derived from the code.
// --explain-url: services/ai-assistant for the optional "Jelaskan hasil ini" (its VERIFIER_ORIGINS must list this host).
// --validators: the consortium's QBFT validators to pin for seal checks; default docs/deployments/consortium/validators.json
// when its chainId is the consortium's. --no-validators leaves them out (an anvil consortium has no seals).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { CONSORTIUM_VALIDATORS_FILE, publicNetworkFile, readConsortium, readPublicNetwork, readValidators } from '@elise/chain/node'
import { configFromDeployments, type ProgramNames } from './config-from-deployments.ts'

const here = dirname(fileURLToPath(import.meta.url))
// paths are relative to where the command was typed (pnpm runs package scripts from the package folder)
const from = (p: string) => resolve(process.env.INIT_CWD ?? process.cwd(), p)
const DEPLOYMENTS = resolve(here, '../../../contracts/deployments')

const { values } = parseArgs({
  args: process.argv.slice(2).filter(a => a !== '--'),
  options: {
    'consortium-rpc': { type: 'string', default: process.env.CONSORTIUM_RPC },
    'public-rpc': { type: 'string', default: process.env.PUBLIC_RPC },
    consortium: { type: 'string' },
    public: { type: 'string' },
    names: { type: 'string' },
    'explain-url': { type: 'string' },
    validators: { type: 'string' },
    'no-validators': { type: 'boolean' },
    out: { type: 'string' },
  },
})

function only(prefix: string) {
  let files: string[] = []
  try {
    files = readdirSync(DEPLOYMENTS).filter(f => f.startsWith(prefix) && f.endsWith('.json'))
  } catch {}
  if (files.length !== 1) {
    console.error(
      `Butuh tepat satu ${prefix}*.json di ${DEPLOYMENTS} (ada ${files.length}); pilih dengan --${prefix.replace(/-$/, '')} <path>`,
    )
    process.exit(1)
  }
  return join(DEPLOYMENTS, files[0] as string)
}

// --public may also name a network of docs/deployments ("base-sepolia"), whose file also gives the RPC and explorer
const publicFile = values.public
  ? /^[a-z0-9-]+$/.test(values.public)
    ? publicNetworkFile(values.public)
    : from(values.public)
  : only('public-')
const network = readPublicNetwork(publicFile)
const consortiumRpc = values['consortium-rpc']
const publicRpc = values['public-rpc'] ?? network.rpcUrl ?? undefined
if (!consortiumRpc || !publicRpc) {
  console.error('Wajib: --consortium-rpc <url> dan --public-rpc <url> (atau env CONSORTIUM_RPC dan PUBLIC_RPC)')
  process.exit(1)
}

const consortiumFile = values.consortium ? from(values.consortium) : only('consortium-')
const names = values.names ? (JSON.parse(readFileSync(from(values.names), 'utf8')) as ProgramNames) : undefined
const consortium = readConsortium(consortiumFile)
function pinnedValidators() {
  if (values['no-validators']) return undefined
  if (values.validators) return readValidators(from(values.validators), consortium.chainId)
  try {
    return readValidators(CONSORTIUM_VALIDATORS_FILE, consortium.chainId)
  } catch {
    return undefined // another chain (or no file): no pinned set
  }
}
const validators = pinnedValidators()
const config = configFromDeployments(consortium, network.deployment, {
  consortiumRpc,
  publicRpc,
  names,
  publicNetwork: { name: network.name, explorer: network.explorer },
  explainUrl: values['explain-url'],
  validators,
})

const out = values.out ? from(values.out) : resolve(here, '../public/config.json')
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`)
console.log(
  `config.json ditulis ke ${out} (konsorsium chain ${config.consortiumChainId}, publik chain ${config.publicChainId}, ${config.programs.length} prodi, ${config.validators.length} validator dipatok)`,
)
