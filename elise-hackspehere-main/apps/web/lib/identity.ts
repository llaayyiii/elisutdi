// Calls from the portal to the identity operator's relayer (services/identity-relayer). Like every service call, a
// fresh short-lived token names the signed-in user; the relayer decides again what they may do. The portal never
// signs a binding: the student's wallet does, in the browser.
import { IDENTITY_AUDIENCE } from '@elise/service-auth'
import { config } from './config.ts'
import type { PortalUser } from './permissions.ts'
import { call, type Result } from './services.ts'

export type BindingState = 'relaying' | 'active' | 'revoking' | 'revoked' | 'failed'
export type Binding = {
  program: string
  identity: `0x${string}`
  did: string
  commitment: `0x${string}`
  state: BindingState
  setTx: string | null
  revokeTx: string | null
  createdAt: string
  updatedAt: string
}
export type DidAttribute = {
  name: string
  label: string | null
  value: `0x${string}`
  validTo: number
  active: boolean
  relayed: boolean
  txHash: string
  blockNumber: number
}
export type DidView = {
  did: string
  identity: `0x${string}`
  owner: `0x${string}`
  nonce: string
  chainId: number
  registry: `0x${string}`
  relayer: `0x${string}`
  nik: DidAttribute | null
  attributes: DidAttribute[]
  document: Record<string, unknown>
}
export type IdentityStats = { program: string; active: number; revoked: number }[]

const notConfigured = { ok: false as const, status: 503, error: 'Layanan identitas belum dikonfigurasi (IDENTITY_RELAYER_URL)' }
export const identityConfigured = () => config().identity !== null

export function identityApi(user: PortalUser) {
  const s = config().identity
  const t = s ? { ...s, aud: IDENTITY_AUDIENCE } : null
  const get = <T>(path: string): Promise<Result<T>> => (t ? call<T>(t, user, 'GET', path) : Promise.resolve(notConfigured))
  const post = <T>(path: string, body: unknown): Promise<Result<T>> =>
    t ? call<T>(t, user, 'POST', path, body) : Promise.resolve(notConfigured)
  return {
    did: (address: string) => get<DidView>(`/did/${encodeURIComponent(address)}`),
    mine: () => get<Binding[]>('/bindings/me'),
    bind: (b: { identity: string; nik: string; name: string; birthDate: string; salt: string; signature: string }) =>
      post<Binding>('/bindings', b),
    revoke: (b: { identity: string; signature: string }) => post<Binding>('/bindings/revoke', b),
    stats: () => get<IdentityStats>('/stats'),
  }
}
