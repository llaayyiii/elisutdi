// docker compose around infra/besu/docker-compose.yml: one compose project per network (default `elise-besu`), so a
// test can run its own throwaway network on other ports and another subnet without touching the persistent one.
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BESU_DIR, COMPOSE_FILE, DEFAULTS, enode, NETWORK_DIR, validators, writeNetwork } from './network.ts'

export type NetworkOptions = {
  project?: string
  rpcPort?: number
  rpcPort2?: number
  subnet?: string
  /** BESU_OPTS of each node (default -Xmx512m) */
  heap?: string
}

export const rpcUrlOf = (o: NetworkOptions = {}) => `http://127.0.0.1:${o.rpcPort ?? DEFAULTS.rpcPort}`

/** Variables docker-compose.yml interpolates. */
export function composeEnv(o: NetworkOptions = {}): Record<string, string> {
  const subnet = o.subnet ?? DEFAULTS.subnet
  const [bootnode] = validators(subnet)
  return {
    COMPOSE_PROJECT_NAME: o.project ?? DEFAULTS.project,
    BESU_SUBNET: subnet,
    BESU_BOOTNODE: enode(bootnode!),
    BESU_RPC_PORT: String(o.rpcPort ?? DEFAULTS.rpcPort),
    BESU_RPC_PORT_2: String(o.rpcPort2 ?? DEFAULTS.rpcPort2),
    ...(o.heap ? { BESU_HEAP: o.heap } : {}),
  }
}

/** infra/besu/.env with the defaults, so a plain `docker compose` in infra/besu works after `pnpm besu:init`. */
export function writeDotEnv() {
  const lines = Object.entries(composeEnv()).map(([k, v]) => `${k}=${v}`)
  writeFileSync(join(BESU_DIR, '.env'), `# written by pnpm besu:init\n${lines.join('\n')}\n`)
}

export function compose(args: string[], o: NetworkOptions = {}, quiet = false) {
  const env = { ...process.env, ...composeEnv(o) }
  const res = spawnSync('docker', ['compose', '-f', COMPOSE_FILE, '-p', env.COMPOSE_PROJECT_NAME as string, ...args], {
    cwd: BESU_DIR,
    env,
    encoding: 'utf8',
    stdio: quiet ? 'pipe' : ['ignore', 'inherit', 'inherit'],
    timeout: 600_000,
  })
  if (res.error) throw new Error(`docker tidak bisa dijalankan (${res.error.message}); Docker/OrbStack sudah berjalan?`)
  if (res.status !== 0) throw new Error(`docker compose ${args.join(' ')} gagal (kode ${res.status})${quiet ? `:\n${res.stderr}` : ''}`)
  return res.stdout ?? ''
}

export async function rpc<T = unknown>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(5000),
  })
  const body = (await res.json()) as { result?: T; error?: { message: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result as T
}

/** Resolves once the node at `url` answers and has produced a new block since we first asked (consensus is live). */
export async function waitForBlocks(url: string, timeoutMs = 120_000): Promise<{ chainId: number; head: number }> {
  const deadline = Date.now() + timeoutMs
  let first: number | undefined
  let lastError = ''
  while (Date.now() < deadline) {
    try {
      const head = Number(await rpc<string>(url, 'eth_blockNumber'))
      first ??= head
      if (head > first) return { chainId: Number(await rpc<string>(url, 'eth_chainId')), head }
    } catch (e) {
      lastError = (e as Error).message
    }
    await new Promise(r => setTimeout(r, 500))
  }
  throw new Error(`Besu di ${url} tidak menghasilkan blok dalam ${timeoutMs / 1000} dtk${lastError ? ` (${lastError})` : ''}`)
}

/** Writes network/ if it is missing, starts the four validators and waits until blocks are produced. */
export async function up(o: NetworkOptions = {}) {
  if (!existsSync(join(NETWORK_DIR, 'genesis.json'))) {
    writeNetwork()
    writeDotEnv()
  }
  compose(['up', '-d', '--wait', '--wait-timeout', '180'], o)
  return waitForBlocks(rpcUrlOf(o))
}

/** Stops the nodes and keeps the chain (Docker volumes). */
export const down = (o: NetworkOptions = {}) => compose(['down'], o)

/** Stops the nodes and deletes the chain (Docker volumes). */
export const destroy = (o: NetworkOptions = {}) => compose(['down', '-v'], o)
