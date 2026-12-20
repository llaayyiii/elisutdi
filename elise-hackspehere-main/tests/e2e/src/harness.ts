// Real local chains for e2e: fresh anvils on free ports with random chain ids, the consortium (and, when a test
// needs it, the public chain) deployed with Deploy.s.sol, and in-process HTTP servers. `cleanup()` undoes
// everything (anvils, servers, deployment files).
import type { Server } from 'node:http'
import type { ConsortiumDeployment, PublicDeployment } from '@elise/chain'
import { readConsortium, readPublic } from '@elise/chain/node'
import {
  addr,
  consortiumVars,
  forgeDeploy,
  freePort,
  KEYS,
  publicVars,
  RESERVED,
  removeDeploymentFiles,
  startAnvil as spawnAnvil,
} from '@elise/local'
import { signServiceToken, type TokenSubject } from '@elise/service-auth'
import { serve } from '@hono/node-server'
import type { Hex } from 'viem'

export { addr, CONTRACTS, freePort, KEYS, KSA, KSB } from '@elise/local'

const cleanups: (() => unknown)[] = []
/** Runs every registered cleanup in reverse order, ignoring individual failures. */
export async function cleanup() {
  while (cleanups.length) {
    try {
      await cleanups.pop()?.()
    } catch (e) {
      console.error('cleanup:', (e as Error).message)
    }
  }
}

/** Default chain id range 910000–919999 (consortium); pass one for a second chain. Either way it gets its own deployment file. */
export async function startAnvil(chainId = 910000 + Math.floor(Math.random() * 10000)) {
  const anvil = await spawnAnvil({ port: await freePort(), chainId })
  process.once('exit', anvil.kill) // backstop if the test process dies
  cleanups.push(anvil.kill)
  return { rpcUrl: anvil.rpcUrl, chainId }
}

/** Runs one Deploy.s.sol contract; its deployment JSON and broadcast log are removed on cleanup. */
function deploy(kind: 'consortium' | 'public', rpcUrl: string, chainId: number, vars: Record<string, string>) {
  cleanups.push(() => removeDeploymentFiles(kind, chainId))
  return forgeDeploy(kind, rpcUrl, chainId, vars)
}

/** Deploy.s.sol:DeployConsortium (deployer #0, PDDikti #2, bank #6, programs KSA → campus A, KSB → campus B). */
export function deployConsortium(rpcUrl: string, chainId: number): ConsortiumDeployment {
  return readConsortium(deploy('consortium', rpcUrl, chainId, consortiumVars()))
}

/** Deploy.s.sol:DeployPublic: the public-chain council and AnchorRegistry, with `anchorer` as ANCHORER. */
export function deployPublic(rpcUrl: string, chainId: number, anchorer: Hex = addr(KEYS.anchorer)): PublicDeployment {
  return readPublic(deploy('public', rpcUrl, chainId, publicVars(anchorer)))
}

/** Serves a Hono app on a free loopback port; closed on cleanup. */
export function listen(app: { fetch: (req: Request) => Response | Promise<Response> }): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, info => {
      if (RESERVED.has(info.port)) return reject(new Error(`port ${info.port} dicadangkan`))
      resolve(`http://127.0.0.1:${info.port}`)
    }) as Server
    cleanups.push(
      () =>
        new Promise<void>(r => {
          server.closeAllConnections()
          server.close(() => r())
        }),
    )
  })
}

export function onCleanup(fn: () => unknown) {
  cleanups.push(fn)
}

export { ANCHORING_AUDIENCE, ATTESTER_AUDIENCE, BANK_GATEWAY_AUDIENCE, campusAudience, KIP_AUDIENCE } from '@elise/service-auth'

export type ServiceSubject = TokenSubject & { aud: string }

/** A fresh short-lived service token, as the portal would sign it. */
export const serviceToken = (secret: string, subject: ServiceSubject) => signServiceToken(secret, subject)

const grants: { base: string; secret: string; subject: ServiceSubject }[] = []
/** `http()` calls to URLs under `baseUrl` carry a fresh token for `subject` unless the call says otherwise. */
export function grant(baseUrl: string, secret: string, subject: ServiceSubject) {
  const g = { base: baseUrl, secret, subject }
  grants.unshift(g)
  cleanups.push(() => {
    const i = grants.indexOf(g)
    if (i >= 0) grants.splice(i, 1)
  })
}

/** A fresh token from the grant covering `url`, or null when none does. */
export function grantedToken(url: string): string | null {
  const granted = grants.find(g => url === g.base || url.startsWith(`${g.base}/`) || url.startsWith(`${g.base}?`))
  return granted ? serviceToken(granted.secret, granted.subject) : null
}

/** JSON request. `opts.token`: a specific token, or null for none; omitted = the granted default for that URL. */
export async function http<T = any>(
  method: string,
  url: string,
  body?: unknown,
  opts: { token?: string | null } = {},
): Promise<{ status: number; body: T }> {
  const token = opts.token !== undefined ? opts.token : grantedToken(url)
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as T }
}
