// Preload for the ELISE launcher (`node --import ~/elise/public-shim.mjs infra/local/src/main.ts …`) so the demo stack
// can be reached on public HTTPS origins (Tailscale Funnel or a Cloudflare Tunnel) without changing the launcher.
// The server runs it through a symlink, ~/elise/public-shim.mjs → ~/elise/repo/infra/deploy/public-shim.mjs, so every
// deploy brings its current version (see docs/deployments/public-proxy.md). It is configured only by
// ~/.config/elise/public.env:
//
//   ELISE_PORTAL_ORIGIN    public origin of the portal (127.0.0.1:4720)
//   ELISE_VERIFIER_ORIGIN  public origin of the verifier (127.0.0.1:4700)
//   ELISE_AI_ORIGIN        public origin of POST /public/verification/explain: ai-assistant (:4724) itself, or the
//                          verifier origin (served there too, proxied to ai-assistant)
//   ELISE_CONSORTIUM_RPC_PUBLIC  optional; default <verifier origin>/rpc (served below, read-only)
//   ELISE_RPC_UPSTREAM     optional; the Besu RPC on the host, default http://127.0.0.1:4730
//   ELISE_CONSORTIUM_DEPLOYMENT  optional; the consortium deployment JSON whose contracts /rpc serves, default
//                          <launcher --data-dir>/deployments/consortium.json (~/elise-data/... when no --data-dir)
//
// What it changes, all in this process:
//   - portal child env: VERIFIER_URL = public verifier, ELISE_COOKIE_SECURE=1 when the portal origin is https
//   - ai-assistant child env: the public verifier origin is added to VERIFIER_ORIGINS (CORS + Origin check of explain)
//   - the launcher's verifier static server: /config.json gets the public consortium RPC, portal and explain URLs, and
//     POST /rpc is a read-only JSON-RPC proxy to Besu that serves exactly the reads the browser verifier makes
//     (public-rpc-policy.mjs: eth_call only to ELISE contracts with the verifier's own selectors, eth_getProof only
//     for the diploma and KTM contracts, block headers; no eth_getLogs, no writes)
import cp from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createProofAllowance, refusal } from './public-rpc-policy.mjs'

const strip = s => (s ?? '').trim().replace(/\/+$/, '')
const PORTAL = strip(process.env.ELISE_PORTAL_ORIGIN)
const VERIFIER = strip(process.env.ELISE_VERIFIER_ORIGIN)
const AI = strip(process.env.ELISE_AI_ORIGIN)
const RPC_PUBLIC = strip(process.env.ELISE_CONSORTIUM_RPC_PUBLIC) || (VERIFIER ? `${VERIFIER}/rpc` : '')
const RPC_UPSTREAM = strip(process.env.ELISE_RPC_UPSTREAM) || 'http://127.0.0.1:4730'

/** The launcher's --data-dir (`--data-dir x` or `--data-dir=x`), else ~/elise-data. */
function dataDirArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data-dir' && argv[i + 1]) return argv[i + 1]
    if (argv[i].startsWith('--data-dir=')) return argv[i].slice('--data-dir='.length)
  }
  return join(homedir(), 'elise-data')
}
const DEPLOYMENT_FILE =
  strip(process.env.ELISE_CONSORTIUM_DEPLOYMENT) || join(resolve(dataDirArg(process.argv)), 'deployments', 'consortium.json')

/** The consortium deployment, re-read when the file changes (a fresh deploy writes it after this process started). */
let deployment = { mtimeMs: -1, value: null }
function currentDeployment() {
  try {
    const { mtimeMs } = statSync(DEPLOYMENT_FILE)
    if (mtimeMs !== deployment.mtimeMs) deployment = { mtimeMs, value: JSON.parse(readFileSync(DEPLOYMENT_FILE, 'utf8')) }
  } catch {
    deployment = { mtimeMs: -1, value: null } // not written yet: nothing that names a contract passes
  }
  return deployment.value
}

/** ai-assistant's loopback URL, learned when the launcher spawns it. */
let aiUpstream = null

const spawn = cp.spawn
cp.spawn = function patchedSpawn(...spawnArgs) {
  const env = spawnArgs[2]?.env // spawn(cmd, args, opts): the launcher always passes all three
  if (env && typeof env === 'object') {
    // the portal (apps/web): the only child started with both of these
    if (env.VERIFIER_URL !== undefined && env.ELISE_SESSION_SECRET !== undefined) {
      if (VERIFIER) env.VERIFIER_URL = `${VERIFIER}/`
      if (PORTAL.startsWith('https://')) env.ELISE_COOKIE_SECURE = '1'
    }
    // ai-assistant
    if (env.VERIFIER_ORIGINS !== undefined) {
      if (env.PORT) aiUpstream = `http://127.0.0.1:${env.PORT}`
      if (VERIFIER) env.VERIFIER_ORIGINS = [env.VERIFIER_ORIGINS, VERIFIER].filter(Boolean).join(',')
    }
  }
  return spawn.apply(this, spawnArgs)
}

const MAX_BODY = 64 * 1024
const MAX_BATCH = 20
const PER_MINUTE = 600
const hits = new Map()

function clientIp(req) {
  const h = req.headers
  return String(h['cf-connecting-ip'] ?? h['x-forwarded-for'] ?? req.socket.remoteAddress ?? '?')
    .split(',')[0]
    .trim()
}

function limited(ip) {
  const now = Date.now()
  const w = hits.get(ip)
  if (!w || now - w.start > 60_000) {
    hits.set(ip, { start: now, n: 1 })
    if (hits.size > 10_000) hits.clear()
    return false
  }
  return ++w.n > PER_MINUTE
}

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
}
const reply = (res, status, body) =>
  res.writeHead(status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

const allowance = createProofAllowance()

function rpcProxy(req, res) {
  if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end()
  if (req.method !== 'POST') return reply(res, 405, rpcError(null, -32600, 'POST JSON-RPC only'))
  if (limited(clientIp(req))) return reply(res, 429, rpcError(null, -32005, 'rate limited'))
  const chunks = []
  let size = 0
  req.on('data', c => {
    size += c.length
    if (size > MAX_BODY) {
      reply(res, 413, rpcError(null, -32600, 'request too large'))
      req.destroy()
    } else chunks.push(c)
  })
  req.on('end', async () => {
    if (res.headersSent) return
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return reply(res, 400, rpcError(null, -32700, 'parse error'))
    }
    const calls = Array.isArray(body) ? body : [body]
    if (calls.length === 0 || calls.length > MAX_BATCH) return reply(res, 400, rpcError(null, -32600, 'bad batch size'))
    const dep = currentDeployment()
    const client = clientIp(req)
    for (const c of calls) {
      const no = refusal(c, dep, { allowance, client })
      if (no) return reply(res, 403, rpcError(c?.id, no.code, no.message))
    }
    // a kwitansi read names its salted key: the same client may now prove that record's storage
    for (const c of calls) if (c.method === 'eth_call') allowance.note(client, c, dep)
    try {
      const up = await fetch(RPC_UPSTREAM, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      })
      res.writeHead(up.status, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(await up.text())
    } catch {
      reply(res, 502, rpcError(null, -32603, 'consortium RPC unavailable'))
    }
  })
}

// POST /public/verification/explain on the verifier's own origin, forwarded to ai-assistant (which still checks the
// Origin header against VERIFIER_ORIGINS and applies its own limits). Lets ELISE_AI_ORIGIN be the verifier origin.
function explainProxy(req, res) {
  if (req.method === 'OPTIONS') return void res.writeHead(204).end()
  if (req.method !== 'POST' || !aiUpstream) return reply(res, 405, { error: 'POST only' })
  if (limited(`explain:${clientIp(req)}`)) return reply(res, 429, { error: 'rate limited' })
  const chunks = []
  let size = 0
  req.on('data', c => {
    size += c.length
    if (size > 16 * 1024) {
      reply(res, 413, { error: 'request too large' })
      req.destroy()
    } else chunks.push(c)
  })
  req.on('end', async () => {
    if (res.headersSent) return
    try {
      const up = await fetch(`${aiUpstream}/public/verification/explain`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: String(req.headers.origin ?? '') },
        body: Buffer.concat(chunks),
        signal: AbortSignal.timeout(120_000),
      })
      const headers = { 'content-type': up.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' }
      const retry = up.headers.get('retry-after')
      if (retry) headers['retry-after'] = retry
      res.writeHead(up.status, headers).end(await up.text())
    } catch {
      reply(res, 502, { error: 'explanation service unavailable' })
    }
  })
}

function withPublicConfig(res) {
  const end = res.end.bind(res)
  res.end = (body, ...rest) => {
    try {
      const c = JSON.parse(String(body))
      if (c && typeof c === 'object' && 'consortiumRpc' in c) {
        if (RPC_PUBLIC) c.consortiumRpc = RPC_PUBLIC
        if (PORTAL) c.portalUrl = PORTAL
        if (AI) c.explainUrl = AI
        body = JSON.stringify(c, null, 2)
      }
    } catch {}
    return end(body, ...rest)
  }
}

// The launcher process itself only runs one HTTP server: the verifier's static host (infra/local/src/static.ts).
const createServer = http.createServer
http.createServer = function patchedCreateServer(...args) {
  const i = args.findIndex(a => typeof a === 'function')
  if (i >= 0) {
    const inner = args[i]
    args[i] = (req, res) => {
      let path = '/'
      try {
        path = new URL(req.url ?? '/', 'http://x').pathname
      } catch {}
      if (path === '/rpc') return rpcProxy(req, res)
      if (path === '/public/verification/explain') return explainProxy(req, res)
      if (path === '/config.json') withPublicConfig(res)
      return inner(req, res)
    }
  }
  return createServer.apply(this, args)
}

syncBuiltinESMExports()
if (PORTAL || VERIFIER || AI)
  console.log(
    `public-shim: portal ${PORTAL || '-'}, verifier ${VERIFIER || '-'}, explain ${AI || '-'}, consortium RPC ${RPC_PUBLIC || '-'}`,
  )
