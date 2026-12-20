// anvil processes: a plain automining chain for tests, or a consortium-like chain that also mines an empty block
// every few seconds (like QBFT) so block time keeps moving for timelocks and expiring pauses.
import { type ChildProcess, spawn } from 'node:child_process'
import { openSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const FOUNDRY_BIN = join(homedir(), '.foundry', 'bin')

export type AnvilOptions = {
  port: number
  chainId: number
  /** seconds between heartbeat blocks; transactions are still mined immediately */
  blockTime?: number
  /** load the chain from this file if it exists, dump it there on exit (and every `stateInterval` seconds) */
  statePath?: string
  stateInterval?: number
  /** number of funded dev accounts (anvil default 10) */
  accounts?: number
  /** append anvil's output here instead of discarding it */
  logFile?: string
  /** own process group, so a terminal Ctrl-C reaches only the parent, which then stops anvil in order */
  detached?: boolean
}

export type Anvil = {
  proc: ChildProcess
  rpcUrl: string
  chainId: number
  /** SIGKILL, no state dump */
  kill: () => void
  /** SIGTERM (anvil dumps --state), then SIGKILL after `timeoutMs` */
  stop: (timeoutMs?: number) => Promise<void>
}

export function anvilArgs(o: AnvilOptions): string[] {
  const args = ['--host', '127.0.0.1', '--port', String(o.port), '--chain-id', String(o.chainId)]
  if (o.blockTime) args.push('--block-time', String(o.blockTime), '--mixed-mining')
  if (o.statePath) args.push('--state', o.statePath)
  if (o.statePath && o.stateInterval) args.push('--state-interval', String(o.stateInterval))
  if (o.accounts) args.push('--accounts', String(o.accounts))
  return args
}

export async function rpc<T = unknown>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await res.json()) as { result?: T; error?: { message: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message}`)
  return body.result as T
}

export function stopProcess(proc: ChildProcess, timeoutMs: number, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs)
    proc.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    proc.kill(signal)
  })
}

/** Starts anvil and resolves once it answers eth_chainId. */
export async function startAnvil(o: AnvilOptions): Promise<Anvil> {
  const out = o.logFile ? openSync(o.logFile, 'a') : 'ignore'
  const proc = spawn(join(FOUNDRY_BIN, 'anvil'), anvilArgs(o), { stdio: ['ignore', out, out], detached: o.detached ?? false })
  const rpcUrl = `http://127.0.0.1:${o.port}`
  const kill = () => {
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
  }
  let spawnError: Error | undefined
  proc.once('error', e => (spawnError = e))
  for (let i = 0; ; i++) {
    try {
      if (Number(await rpc(rpcUrl, 'eth_chainId')) === o.chainId) break
    } catch {}
    if (spawnError) throw new Error(`anvil tidak bisa dijalankan (${spawnError.message}); Foundry terpasang di ${FOUNDRY_BIN}?`)
    if (proc.exitCode !== null)
      throw new Error(`anvil berhenti saat dijalankan (kode ${proc.exitCode})${o.logFile ? `, lihat ${o.logFile}` : ''}`)
    if (i > 300) {
      kill()
      throw new Error(`anvil di port ${o.port} tidak menjawab`)
    }
    await new Promise(r => setTimeout(r, 100))
  }
  return { proc, rpcUrl, chainId: o.chainId, kill, stop: (timeoutMs = 15_000) => stopProcess(proc, timeoutMs) }
}
