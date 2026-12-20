// Identity relayer (run by the identity operator, e.g. INA Digital): holds only RELAYER_KEY, which pays gas. A student
// binds their NIK to their DID (did:ethr:<wallet>) by signing EIP-712 SetAttribute in their own browser wallet; the
// relayer checks the NIK with the population registry (Dukcapil: match / no match), recomputes the salted commitment the
// student signed, and relays setAttributeSigned to EthereumDIDRegistry. It cannot forge a binding: the registry checks
// the student's signature. The NIK, salt, name and birth date pass through memory only; what it keeps is the
// commitment (already public on-chain) and the transactions.
import { type ConsortiumDeployment, chainFor, revertName, rpcTransport } from '@elise/chain'
import { readConsortium } from '@elise/chain/node'
import { didOf } from '@elise/credentials'
import { NIK_ATTRIBUTE, NIK_VALIDITY_SEC, nikCommitment, normalizeNik } from '@elise/hashing'
import { didDomain, REVOKE_ATTRIBUTE_TYPES, SET_ATTRIBUTE_TYPES } from '@elise/hashing/typed-data'
import { assertSecret, authenticate, forbidden, IDENTITY_AUDIENCE, ServiceAuthError, secretFromEnv } from '@elise/service-auth'
import { serve } from '@hono/node-server'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  createPublicClient,
  getAddress,
  type Hex,
  hexToString,
  isAddress,
  type PublicClient,
  parseSignature,
  recoverTypedDataAddress,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { type AttributeEvent, chainRegistry, type Registry, sameAddress } from './registry.ts'
import { type Binding, openStore } from './store.ts'

export { type AttributeEvent, chainRegistry, type Registry } from './registry.ts'
export { openStore } from './store.ts'

export type Config = {
  relayerKey: Hex
  rpcUrl: string
  chainId: number
  deployment: string | ConsortiumDeployment
  /** population registry check (in the demo: mocks/dukcapil) and this operator's client key there */
  dukcapil: { url: string; apiKey: string }
  dataDir: string
  rpcPollMs?: number
  /** failed registry checks a student gets per 24 hours (default 5): the relayer is no NIK oracle */
  maxFailedChecks?: number
  /** secret shared with the portal for service tokens (SERVICE_AUTH_SECRET, at least 32 characters; required) */
  auth: { secret: string }
}

/** Test seams: another registry (no chain) or another fetch for Dukcapil. */
export type Deps = { registry?: Registry; fetch?: typeof fetch; now?: () => number }

class RelayerError extends Error {
  readonly status: ContentfulStatusCode
  constructor(status: ContentfulStatusCode, message: string) {
    super(message)
    this.status = status
  }
}
const fail = (status: ContentfulStatusCode, message: string) => new RelayerError(status, message)

const HEX32 = /^0x[0-9a-fA-F]{64}$/
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 24 * 3600 * 1000

function serial() {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job)
    tail = run.catch(() => undefined)
    return run
  }
}

const addressOf = (v: unknown, what = 'identity') => {
  if (typeof v !== 'string' || !isAddress(v, { strict: false })) throw fail(400, `${what} harus alamat dompet`)
  return getAddress(v)
}
const signatureOf = (v: unknown) => {
  if (typeof v !== 'string' || !SIGNATURE.test(v)) throw fail(400, 'signature harus tanda tangan 65 byte')
  return v as Hex
}
const birthDateOf = (v: unknown) => {
  const m = typeof v === 'string' ? DATE.exec(v) : null
  const d = m ? new Date(`${v}T00:00:00Z`) : null
  if (!m || !d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw fail(400, 'birthDate harus tanggal YYYY-MM-DD')
  return v as string
}
const vrs = (signature: Hex) => {
  const { r, s, v, yParity } = parseSignature(signature)
  return { v: Number(v ?? BigInt(yParity + 27)), r, s }
}

/** What a student (or the portal on their behalf) sees of a binding. No NIK: the relayer never had it at rest. */
export type BindingView = {
  program: string
  identity: Hex
  did: string
  commitment: Hex
  state: Binding['state']
  setTx: Hex | null
  revokeTx: Hex | null
  createdAt: string
  updatedAt: string
}
const viewOf = (b: Binding): BindingView => ({
  program: b.program,
  identity: b.identity,
  did: didOf(b.identity),
  commitment: b.commitment,
  state: b.state,
  setTx: b.set_tx,
  revokeTx: b.revoke_tx,
  createdAt: b.created_at,
  updatedAt: b.updated_at,
})

export type AttributeView = {
  name: Hex
  /** the name as text when it is one, e.g. "elise/nikHash" */
  label: string | null
  value: Hex
  validTo: number
  active: boolean
  /** relayed by this operator, i.e. checked with Dukcapil before it went on-chain */
  relayed: boolean
  txHash: Hex
  blockNumber: number
}

export type DidView = {
  did: string
  identity: Hex
  owner: Hex
  /** the registry nonce the next signature must use */
  nonce: string
  chainId: number
  registry: Hex
  relayer: Hex
  /** the latest NIK binding attribute, if any */
  nik: AttributeView | null
  /** current state of every attribute (name, value) the identity ever had */
  attributes: AttributeView[]
  document: Record<string, unknown>
}

const labelOf = (name: Hex) => {
  try {
    const s = hexToString(name, { size: 32 })
    return /^[\x20-\x7e]+$/.test(s) ? s : null
  } catch {
    return null
  }
}

export function createRelayer(config: Config, deps: Deps = {}) {
  const account = privateKeyToAccount(config.relayerKey)
  let registry = deps.registry
  if (!registry) {
    const dep = typeof config.deployment === 'string' ? readConsortium(config.deployment) : config.deployment
    if (dep.chainId !== config.chainId) throw new Error(`deployment untuk chain ${dep.chainId}, bukan ${config.chainId}`)
    const chain = chainFor(config.chainId, config.rpcUrl)
    const client = createPublicClient({ chain, transport: rpcTransport(config.rpcUrl), pollingInterval: config.rpcPollMs ?? 4000 })
    registry = chainRegistry({ chain, client: client as PublicClient }, account, dep.did)
  }
  const reg = registry
  const store = openStore(config.dataDir)
  const exclusive = serial()
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const maxFailed = config.maxFailedChecks ?? 5
  const domain = didDomain(reg.chainId, reg.address)

  /** Dukcapil's answer for one person: true only when NIK, name and birth date all match. */
  async function dukcapil(nik: string, name: string, birthDate: string): Promise<boolean> {
    let res: Response
    try {
      res = await doFetch(`${config.dukcapil.url}/verifikasi`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': config.dukcapil.apiKey },
        body: JSON.stringify({ nik, name, birthDate }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      throw fail(502, 'Dukcapil tidak bisa dihubungi')
    }
    const json = (await res.json().catch(() => null)) as { match?: unknown } | null
    if (!res.ok || typeof json?.match !== 'boolean') throw fail(502, `Dukcapil menjawab ${res.status}`)
    return json.match
  }

  /** The registry's owner of `identity` and the nonce its next signature must carry. */
  async function signerState(identity: Hex) {
    const owner = await reg.ownerOf(identity)
    return { owner, nonce: await reg.nonceOf(owner) }
  }

  /**
   * Binds the student's NIK: their wallet signed SetAttribute(identity, "elise/nikHash", nikCommitment(nik, salt),
   * NIK_VALIDITY_SEC, nonce). Checked in this order, so a bad signature never reaches Dukcapil and a no-match never
   * reaches the chain: signature → Dukcapil → relay.
   */
  async function bind(student: { nim: string; program: string }, input: Record<string, unknown>): Promise<BindingView> {
    const identity = addressOf(input.identity)
    let nik: string
    try {
      nik = normalizeNik(String(input.nik ?? ''))
    } catch {
      throw fail(400, 'NIK harus 16 digit')
    }
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 100) throw fail(400, 'name wajib')
    const name = input.name.trim()
    const birthDate = birthDateOf(input.birthDate)
    if (typeof input.salt !== 'string' || !HEX32.test(input.salt)) throw fail(400, 'salt harus 32 byte hex')
    const salt = input.salt as Hex
    const signature = signatureOf(input.signature)
    const commitment = nikCommitment(nik, salt)

    return exclusive(async () => {
      if (store.liveOfNim(student.nim)) throw fail(409, 'NIK Anda sudah terikat ke DID. Cabut pengikatan lama dulu untuk mengganti.')
      if (store.liveOfIdentity(identity)) throw fail(409, 'Dompet ini sudah dipakai pengikatan NIK mahasiswa lain')
      if (store.failuresSince(student.nim, now() - DAY_MS) >= maxFailed)
        throw fail(429, `Terlalu banyak percobaan yang tidak cocok (${maxFailed} per 24 jam). Coba lagi besok.`)

      const { owner, nonce } = await signerState(identity)
      const signer = await recoverTypedDataAddress({
        domain,
        types: SET_ATTRIBUTE_TYPES,
        primaryType: 'SetAttribute',
        message: { identity, name: NIK_ATTRIBUTE, value: commitment, validity: BigInt(NIK_VALIDITY_SEC), nonce },
        signature,
      }).catch(() => null)
      if (!signer || !sameAddress(signer, owner))
        throw fail(400, 'Tanda tangan tidak sah: bukan dari pemilik DID ini, atau data yang ditandatangani berbeda')

      if (!(await dukcapil(nik, name, birthDate))) {
        store.failure(student.nim, now())
        throw fail(422, 'Data tidak cocok dengan data kependudukan (Dukcapil). Periksa NIK, nama, dan tanggal lahir.')
      }

      const id = store.add({ nim: student.nim, program: student.program, identity, commitment })
      try {
        const tx = await reg.setAttributeSigned({
          identity,
          ...vrs(signature),
          name: NIK_ATTRIBUTE,
          value: commitment,
          validity: BigInt(NIK_VALIDITY_SEC),
        })
        store.update(id, { state: 'active', set_tx: tx })
      } catch (e) {
        const reason = revertName(e) ?? 'transaksi gagal'
        store.update(id, { state: 'failed', error: reason })
        throw fail(502, `Pengikatan tidak tercatat di chain (${reason})`)
      }
      return viewOf(store.get(id) as Binding)
    })
  }

  /** Revokes the student's active binding: their wallet signed RevokeAttribute over the same commitment. */
  async function revoke(student: { nim: string }, input: Record<string, unknown>): Promise<BindingView> {
    const identity = addressOf(input.identity)
    const signature = signatureOf(input.signature)
    return exclusive(async () => {
      const b = store.liveOfNim(student.nim)
      if (b?.state !== 'active') throw fail(404, 'Belum ada pengikatan NIK yang aktif')
      if (!sameAddress(b.identity, identity)) throw fail(400, `Pengikatan ini milik DID ${didOf(b.identity)}`)
      const { owner, nonce } = await signerState(identity)
      const signer = await recoverTypedDataAddress({
        domain,
        types: REVOKE_ATTRIBUTE_TYPES,
        primaryType: 'RevokeAttribute',
        message: { identity, name: NIK_ATTRIBUTE, value: b.commitment, nonce },
        signature,
      }).catch(() => null)
      if (!signer || !sameAddress(signer, owner)) throw fail(400, 'Tanda tangan tidak sah: bukan dari pemilik DID ini')
      store.update(b.id, { state: 'revoking' })
      try {
        const tx = await reg.revokeAttributeSigned({ identity, ...vrs(signature), name: NIK_ATTRIBUTE, value: b.commitment })
        store.update(b.id, { state: 'revoked', revoke_tx: tx, error: null })
      } catch (e) {
        const reason = revertName(e) ?? 'transaksi gagal'
        store.update(b.id, { state: 'active', error: reason })
        throw fail(502, `Pencabutan tidak tercatat di chain (${reason})`)
      }
      return viewOf(store.get(b.id) as Binding)
    })
  }

  /** The DID document of `address` from the registry's events, with this relayer's bindings marked. */
  async function did(address: unknown): Promise<DidView> {
    const identity = addressOf(address, 'alamat')
    const [{ owner, nonce }, events] = await Promise.all([signerState(identity), reg.attributes(identity)])
    const nowSec = Math.floor(now() / 1000)
    const latest = new Map<string, AttributeEvent>()
    for (const e of events) latest.set(`${e.name}:${e.value.toLowerCase()}`, e)
    const attributes: AttributeView[] = [...latest.values()].map(e => ({
      name: e.name,
      label: labelOf(e.name),
      value: e.value,
      validTo: e.validTo,
      active: e.validTo > nowSec,
      relayed: sameAddress(e.sender, account.address),
      txHash: e.txHash,
      blockNumber: e.blockNumber,
    }))
    const nikEvents = events.filter(e => e.name.toLowerCase() === NIK_ATTRIBUTE.toLowerCase())
    const lastNik = nikEvents.at(-1)
    const nik = lastNik
      ? (attributes.find(
          a => a.name.toLowerCase() === NIK_ATTRIBUTE.toLowerCase() && a.value.toLowerCase() === lastNik.value.toLowerCase(),
        ) ?? null)
      : null
    const id = didOf(identity)
    return {
      did: id,
      identity,
      owner,
      nonce: nonce.toString(),
      chainId: reg.chainId,
      registry: reg.address,
      relayer: account.address,
      nik,
      attributes,
      document: {
        '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/suites/secp256k1recovery-2020/v2'],
        id,
        controller: didOf(owner),
        verificationMethod: [
          {
            id: `${id}#controller`,
            type: 'EcdsaSecp256k1RecoveryMethod2020',
            controller: id,
            blockchainAccountId: `eip155:${reg.chainId}:${owner}`,
          },
        ],
        authentication: [`${id}#controller`],
        assertionMethod: [`${id}#controller`],
      },
    }
  }

  return {
    address: account.address,
    bind,
    revoke,
    did,
    bindings: (nim: string) => store.ofNim(nim).map(viewOf),
    stats: () => store.stats(),
    storePath: store.path,
    close: () => store.close(),
  }
}

export type Relayer = ReturnType<typeof createRelayer>

export function createApp(config: Config, deps: Deps = {}) {
  assertSecret(config.auth?.secret) // before any store opens
  if (!config.dukcapil?.url || !config.dukcapil.apiKey) throw new Error('DUKCAPIL_URL dan DUKCAPIL_API_KEY wajib')
  const { secret } = config.auth
  const relayer = createRelayer(config, deps)
  const app = new Hono()
  const body = async (c: Context) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const claimsOf = (c: Context) => authenticate(c.req.header('authorization'), { secret, audience: IDENTITY_AUDIENCE })
  const studentOf = (c: Context) => {
    const k = claimsOf(c)
    if (k.role !== 'mahasiswa' || !k.nim || !k.program) throw forbidden('Hanya mahasiswa untuk dirinya sendiri')
    return { nim: k.nim.trim().toUpperCase(), program: k.program }
  }
  // no request body or NIK ever reaches a log: errors answer with their own message only
  app.onError((e, c) => {
    if (e instanceof ServiceAuthError) return c.json({ error: e.message }, e.status)
    if (e instanceof RelayerError) return c.json({ error: e.message }, e.status)
    console.error(`${c.req.method} ${c.req.path} failed:`, e)
    return c.json({ error: 'galat internal', revert: revertName(e) ?? null }, 500)
  })
  app.get('/health', c => c.json({ ok: true, address: relayer.address }))
  app.post('/bindings', async c => c.json(await relayer.bind(studentOf(c), await body(c)), 201))
  app.post('/bindings/revoke', async c => c.json(await relayer.revoke(studentOf(c), await body(c))))
  app.get('/bindings/me', c => c.json(relayer.bindings(studentOf(c).nim)))
  app.get('/stats', c => {
    if (claimsOf(c).role !== 'pemerintah') throw forbidden('Hanya Pemerintah')
    return c.json(relayer.stats())
  })
  // a DID document is public on-chain anyway; any signed-in portal user may resolve one
  app.get('/did/:address', async c => {
    claimsOf(c)
    return c.json(await relayer.did(c.req.param('address')))
  })
  return { app, relayer, close: () => relayer.close() }
}

const need = (env: NodeJS.ProcessEnv, k: string) => {
  const v = env[k]?.trim()
  if (!v) throw new Error(`${k} belum di-set`)
  return v
}

export function configFromEnv(env = process.env): Config & { port: number; host: string } {
  return {
    relayerKey: need(env, 'RELAYER_KEY') as Hex,
    rpcUrl: need(env, 'RPC_URL'),
    chainId: Number(need(env, 'CHAIN_ID')),
    deployment: need(env, 'DEPLOYMENT'),
    dukcapil: { url: need(env, 'DUKCAPIL_URL').replace(/\/+$/, ''), apiKey: need(env, 'DUKCAPIL_API_KEY') },
    dataDir: env.DATA_DIR ?? '.data',
    rpcPollMs: env.RPC_POLL_MS ? Number(env.RPC_POLL_MS) : undefined,
    maxFailedChecks: env.MAX_FAILED_CHECKS ? Number(env.MAX_FAILED_CHECKS) : undefined,
    auth: { secret: secretFromEnv(env, 'identity-relayer') },
    port: Number(env.PORT ?? 4722),
    host: env.HOST ?? '127.0.0.1',
  }
}

export function start(env = process.env) {
  const config = configFromEnv(env)
  const { app } = createApp(config)
  return serve({ fetch: app.fetch, port: config.port, hostname: config.host }, i =>
    console.log(`identity-relayer di http://${i.address}:${i.port}`),
  )
}
