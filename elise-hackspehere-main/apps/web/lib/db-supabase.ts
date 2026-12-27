// Portal database backed by Supabase (PostgREST over HTTPS). No extra SDK needed.
// Requires apps/web/supabase/schema.sql to be executed once in the Supabase SQL Editor.
import { randomBytes } from 'node:crypto'
import { isWalletContext, WALLET_CONTEXTS, type WalletContext } from '@elise/hashing/contexts'
import { getAddress } from 'viem'
import type { SupabaseConfig } from './config.ts'
import {
  assertNewUser,
  type LinkPurpose,
  linkTokenHash,
  type NewUser,
  PASSWORD_LINK_TTL_SEC,
  type PortalStore,
  toUserRow,
  type UserRow,
} from './db.ts'

const USER_SELECT = 'id,login,name,role,program,nim,agency,wallet,superadmin,password_hash,session_version,created_at,active,created_by'
const REQUEST_TIMEOUT_MS = 10_000

/**
 * Supabase header format:
 * - Always pass `apikey`.
 * - Legacy JWT service_role keys (starting with `eyJ`) also use `Authorization: Bearer`.
 * - New opaque `sb_secret_...` keys must only be sent in `apikey`.
 */
export function supabaseHeaders(serviceKey: string, extra?: Record<string, string>): Record<string, string> {
  const isJwt = serviceKey.startsWith('eyJ')
  return {
    apikey: serviceKey,
    ...(isJwt ? { Authorization: `Bearer ${serviceKey}` } : {}),
    ...extra,
  }
}

type WalletJoinRow = { wallet: string | null; wallet_contexts?: { context: string; address: string }[] }

function pickWallet(rows: WalletJoinRow[] | null, context: WalletContext): string | null {
  const row = rows?.[0]
  if (!row) return null
  const match = row.wallet_contexts?.find(c => c.context === context)
  return match?.address ?? row.wallet ?? null
}

function formatError(status: number, body: string, path: string): Error {
  let detail = body
  try {
    const parsed = JSON.parse(body) as { message?: string; hint?: string; code?: string }
    if (parsed.code === 'PGRST205' || parsed.code === '42P01')
      return new Error(`Tabel Supabase belum dibuat (${path}). Jalankan apps/web/supabase/schema.sql di SQL Editor Supabase.`)
    if (parsed.code === 'PGRST202')
      return new Error(`Fungsi RPC Supabase belum dibuat (${path}). Jalankan apps/web/supabase/schema.sql di SQL Editor Supabase.`)
    detail = [parsed.message, parsed.hint].filter(Boolean).join(' — ') || body
  } catch {}
  return new Error(`Supabase error ${status} (${path}): ${detail}`)
}

export function openSupabaseDb(cfg: SupabaseConfig, fetchImpl: typeof fetch = fetch): PortalStore {
  const base = `${cfg.url}/rest/v1`

  async function request<T>(method: string, path: string, body?: unknown, prefer?: string): Promise<T> {
    const headers = supabaseHeaders(cfg.serviceKey, {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
    })
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw formatError(res.status, await res.text(), path)
    if (res.status === 204) return undefined as T
    const text = await res.text()
    return (text ? JSON.parse(text) : undefined) as T
  }

  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    return request<T>('POST', `/rpc/${fn}`, args)
  }

  const q = (params: Record<string, string>) => new URLSearchParams(params).toString()

  return {
    async userById(id) {
      if (!Number.isSafeInteger(id) || id <= 0) return undefined
      const rows = await request<Record<string, unknown>[]>('GET', `/users?${q({ select: USER_SELECT, id: `eq.${id}`, limit: '1' })}`)
      return toUserRow(rows[0])
    },

    async userByLogin(login) {
      const normalized = login.trim().toLowerCase()
      if (!normalized) return undefined
      const rows = await request<Record<string, unknown>[]>(
        'GET',
        `/users?${q({ select: USER_SELECT, login_lower: `eq.${normalized}`, limit: '1' })}`,
      )
      return toUserRow(rows[0])
    },

    async walletOf(program, nim, context) {
      const rows = await request<WalletJoinRow[]>(
        'GET',
        `/users?${q({
          select: 'wallet,wallet_contexts(context,address)',
          role: 'eq.mahasiswa',
          program: `eq.${program}`,
          nim: `eq.${nim}`,
          limit: '1',
        })}`,
      )
      return pickWallet(rows, context)
    },

    async walletByNim(nim, context) {
      const normalized = nim.trim().toUpperCase()
      if (!normalized) return null
      const rows = await request<WalletJoinRow[]>(
        'GET',
        `/users?${q({
          select: 'wallet,wallet_contexts(context,address)',
          role: 'eq.mahasiswa',
          nim_upper: `eq.${normalized}`,
          limit: '1',
        })}`,
      )
      return pickWallet(rows, context)
    },

    async contextWallets(userId) {
      const rows = await request<{ context: string; address: string }[]>(
        'GET',
        `/wallet_contexts?${q({ select: 'context,address', user_id: `eq.${userId}` })}`,
      )
      return Object.fromEntries(rows.filter(r => isWalletContext(r.context)).map(r => [r.context, r.address]))
    },

    async registerWallets(userId, wallet, contexts) {
      const normalized = Object.fromEntries(WALLET_CONTEXTS.map(c => [c, getAddress(contexts[c])]))
      await rpc<void>('elise_register_wallets', {
        p_user_id: userId,
        p_wallet: getAddress(wallet),
        p_contexts: normalized,
      })
    },

    async createUser(u: NewUser) {
      assertNewUser(u)
      const rows = await request<{ id: number }[]>(
        'POST',
        '/users?select=id',
        {
          login: u.login.trim(),
          name: u.name,
          role: u.role,
          program: u.program ?? null,
          nim: u.nim ?? null,
          agency: u.agency ?? null,
          wallet: u.wallet ?? null,
          superadmin: Boolean(u.superadmin),
          password_hash: u.passwordHash,
          created_at: new Date().toISOString(),
          created_by: u.createdBy ?? null,
        },
        'return=representation',
      )
      if (!rows[0]) throw new Error('Supabase gagal membuat akun baru')
      return Number(rows[0].id)
    },

    async staffOf(program) {
      const rows = await request<Record<string, unknown>[]>(
        'GET',
        `/users?${q({ select: USER_SELECT, program: `eq.${program}`, role: 'in.(admin,dosen)', order: 'id.asc' })}`,
      )
      return rows.map(r => toUserRow(r) as UserRow)
    },

    async campusAdmins() {
      const rows = await request<Record<string, unknown>[]>(
        'GET',
        `/users?${q({ select: USER_SELECT, role: 'eq.admin', order: 'program.asc,id.asc' })}`,
      )
      return rows.map(r => toUserRow(r) as UserRow)
    },

    async setActive(id, active) {
      await rpc<void>('elise_set_active', { p_user_id: id, p_active: active })
    },

    async createPasswordLink(userId, purpose: LinkPurpose, createdBy, now = Math.floor(Date.now() / 1000), ttlSec = PASSWORD_LINK_TTL_SEC) {
      const token = randomBytes(32).toString('base64url')
      await rpc<void>('elise_create_password_link', {
        p_token_hash: linkTokenHash(token),
        p_user_id: userId,
        p_purpose: purpose,
        p_created_by: createdBy,
        p_now: now,
        p_expires_at: now + ttlSec,
      })
      return token
    },

    async passwordLink(token, now = Math.floor(Date.now() / 1000)) {
      const rows = await request<{ purpose: LinkPurpose; expires_at: number; users: Record<string, unknown> | null }[]>(
        'GET',
        `/password_links?${q({
          select: `purpose,expires_at,users(${USER_SELECT})`,
          token_hash: `eq.${linkTokenHash(token)}`,
          used_at: 'is.null',
          expires_at: `gt.${now}`,
          limit: '1',
        })}`,
      )
      const l = rows[0]
      const user = toUserRow(l?.users)
      return l && user?.active ? { user, purpose: l.purpose, expiresAt: Number(l.expires_at) } : null
    },

    async consumePasswordLink(token, passwordHash, now = Math.floor(Date.now() / 1000)) {
      const updated = await rpc<Record<string, unknown> | null>('elise_consume_password_link', {
        p_token_hash: linkTokenHash(token),
        p_password_hash: passwordHash,
        p_now: now,
      })
      return toUserRow(updated) ?? null
    },

    async openLinkOf(userId, now = Math.floor(Date.now() / 1000)) {
      const rows = await request<{ purpose: LinkPurpose; expires_at: number }[]>(
        'GET',
        `/password_links?${q({
          select: 'purpose,expires_at',
          user_id: `eq.${userId}`,
          used_at: 'is.null',
          expires_at: `gt.${now}`,
          order: 'created_at.desc',
          limit: '1',
        })}`,
      )
      return rows[0] ? { purpose: rows[0].purpose, expires_at: Number(rows[0].expires_at) } : null
    },

    async bumpSessionVersion(id) {
      await rpc<void>('elise_bump_session_version', { p_user_id: id })
    },

    async setPassword(id, hash) {
      await rpc<void>('elise_set_password', { p_user_id: id, p_password_hash: hash })
    },

    async count() {
      const res = await fetchImpl(`${base}/users?select=id&limit=1`, {
        method: 'HEAD',
        headers: supabaseHeaders(cfg.serviceKey, { Prefer: 'count=exact' }),
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!res.ok) throw formatError(res.status, await res.text(), '/users')
      const range = res.headers.get('content-range') ?? ''
      const total = range.split('/')[1]
      return total && total !== '*' ? Number(total) : 0
    },

    async recordFailure(keys, at) {
      if (!keys.length) return
      await request<void>(
        'POST',
        '/login_failures',
        keys.map(key => ({ key, at })),
        'return=minimal',
      )
    },

    async failures(key, since) {
      const rows = await request<{ at: number }[]>('GET', `/login_failures?${q({ select: 'at', key: `eq.${key}`, at: `gt.${since}` })}`)
      return rows.map(r => Number(r.at))
    },

    async clearFailures(key) {
      await request<void>('DELETE', `/login_failures?${q({ key: `eq.${key}` })}`, undefined, 'return=minimal')
    },

    async pruneFailures(before) {
      await request<void>('DELETE', `/login_failures?${q({ at: `lte.${before}` })}`, undefined, 'return=minimal')
    },

    close() {},
  }
}
