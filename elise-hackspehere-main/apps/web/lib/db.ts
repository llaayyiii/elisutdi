// Portal database (node:sqlite): accounts, the public addresses of student wallets, one-time password links, and
// failed login attempts. No grades, reports or keys live here.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { programIdOf } from '@elise/chain'
import { contextPrivateKey, isWalletContext, WALLET_CONTEXTS, type WalletContext } from '@elise/hashing/contexts'
import { getAddress, toHex } from 'viem'
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'
import { AGENCIES, type Agency, type PortalUser, ROLES, type Role } from './permissions.ts'

export type UserRow = PortalUser & {
  password_hash: string
  session_version: number
  created_at: string
  /** false: deactivated by an admin; cannot sign in and every session is void */
  active: boolean
  created_by: string | null
}

/** What a one-time link is for: setting the first password of a new account, or a reset by an admin. */
export type LinkPurpose = 'setup' | 'reset'
/** How long a one-time password link works. */
export const PASSWORD_LINK_TTL_SEC = 72 * 60 * 60

/** The link token is shown once; only its SHA-256 is stored. */
export const linkTokenHash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex')

export type NewUser = {
  login: string
  name: string
  role: Role
  program?: string | null
  nim?: string | null
  agency?: Agency | null
  wallet?: string | null
  superadmin?: boolean
  passwordHash: string
  /** login of the admin who made the account (staff management, onboarding) */
  createdBy?: string | null
}

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'

/** Demo accounts (only with ELISE_DEMO=1). Student wallets are public addresses; the portal never holds their keys. */
export const DEMO_ACCOUNTS: Omit<NewUser, 'passwordHash'>[] = [
  { login: 'admin.ksa', name: 'Admin Prodi Informatika', role: 'admin', program: KSA },
  { login: 'dosen.ksa', name: 'Dr. Rina Kusuma', role: 'dosen', program: KSA },
  { login: 'admin.ksb', name: 'Admin Prodi Sistem Informasi', role: 'admin', program: KSB },
  { login: 'superadmin', name: 'Superadmin Kemdikti', role: 'pemerintah', agency: 'KEMDIKTI', superadmin: true },
  { login: 'pddikti', name: 'Petugas PDDikti', role: 'pemerintah', agency: 'PDDIKTI' },
  { login: 'lldikti', name: 'Petugas LLDIKTI Wilayah III', role: 'pemerintah', agency: 'LLDIKTI' },
  { login: 'puslapdik', name: 'Petugas Puslapdik', role: 'pemerintah', agency: 'PUSLAPDIK' },
  { login: 'pemprov', name: 'Petugas Dinas Pendidikan Provinsi', role: 'pemerintah', agency: 'PEMPROV' },
  {
    login: '2305110001',
    name: 'Ahmad Fauzi',
    role: 'mahasiswa',
    program: KSA,
    nim: '2305110001',
    wallet: '0xbDA5747bFD65F08deb54cb465eB87D40e51B197E',
  },
  {
    login: '2305110002',
    name: 'Siti Rahmawati',
    role: 'mahasiswa',
    program: KSA,
    nim: '2305110002',
    wallet: '0x2546BcD3c84621e976D8185a91A922aE77ECEc30',
  },
  {
    login: '2305110003',
    name: 'Dimas Pratama',
    role: 'mahasiswa',
    program: KSA,
    nim: '2305110003',
    wallet: '0xdD2FD4581271e230360230F9337D5c0430Bf44C0',
  },
  {
    login: '2307120001',
    name: 'Putri Lestari',
    role: 'mahasiswa',
    program: KSB,
    nim: '2307120001',
    wallet: '0x8626f6940E2eb28930eFb4CeF49B2d1F2C9C1199',
  },
  {
    login: '2307120002',
    name: 'Bagus Saputra',
    role: 'mahasiswa',
    program: KSB,
    nim: '2307120002',
    wallet: '0x09DB0a93B389bEF724429898f539AEB7ac2Dd55f',
  },
]

/**
 * Demo only: the anvil development account (public "test test … junk" mnemonic) behind each demo student's wallet, so
 * the browser's demo wallet can derive the same key and sign for what the demo story sent there. Indices, not keys.
 */
export const DEMO_WALLET_INDEX: Readonly<Record<string, number>> = {
  '2305110001': 17,
  '2305110002': 16,
  '2305110003': 18,
  '2307120001': 19,
  '2307120002': 20,
}

/** Anvil's public development mnemonic, behind the demo students' wallets (demo mode only). */
const DEV_MNEMONIC = 'test test test test test test test test test test test junk'

/**
 * Demo only: the per-context addresses of a demo student's wallet, derived exactly as the browser's demo wallet derives
 * them from the same public development key (see contextPrivateKey). Only the addresses are kept.
 */
export function demoContextWallets(login: string, program: string): Record<WalletContext, string> | null {
  const index = DEMO_WALLET_INDEX[login]
  const key = index === undefined ? null : mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index }).getHdKey().privateKey
  if (!key) return null
  const seed = toHex(key)
  return Object.fromEntries(
    WALLET_CONTEXTS.map(c => [c, privateKeyToAccount(contextPrivateKey(seed, c, programIdOf(program))).address]),
  ) as Record<WalletContext, string>
}

/** The account behind each persona of the demo switch ("Lihat sebagai"); Pemerintah is the governance superadmin. */
export const DEMO_PERSONAS = { kampus: 'admin.ksa', pemerintah: 'superadmin', mahasiswa: '2305110002' } as const

const USER_COLUMNS =
  'id, login, name, role, program, nim, agency, wallet, superadmin, password_hash, session_version, created_at, active, created_by'

function usersTable(name: string) {
  return `create table if not exists ${name}(
      id integer primary key autoincrement,
      login text not null unique collate nocase,
      name text not null,
      role text not null check (role in (${ROLES.map(r => `'${r}'`).join(',')})),
      program text, nim text,
      agency text check (agency is null or agency in (${AGENCIES.map(a => `'${a}'`).join(',')})),
      wallet text,
      superadmin integer not null default 0 check (superadmin in (0, 1) and (superadmin = 0 or role = 'pemerintah')),
      password_hash text not null,
      session_version integer not null default 1,
      created_at text not null,
      active integer not null default 1 check (active in (0, 1)),
      created_by text);`
}

/**
 * Databases made before the superadmin existed: the users table lacks the column and its agency check lacks KEMDIKTI.
 * SQLite can't change a check constraint in place, so the table is rebuilt once, inside one transaction, keeping ids
 * (and with them every session).
 */
function migrateUsers(db: DatabaseSync) {
  const current = () => (db.prepare("select sql from sqlite_master where type = 'table' and name = 'users'").get() as { sql: string }).sql
  if (current().includes('superadmin') && AGENCIES.every(a => current().includes(`'${a}'`))) return
  db.exec('begin immediate')
  try {
    if (!(current().includes('superadmin') && AGENCIES.every(a => current().includes(`'${a}'`)))) {
      const old = (db.prepare('pragma table_info(users)').all() as { name: string }[]).map(c => c.name)
      const keep = USER_COLUMNS.split(', ').filter(c => old.includes(c))
      db.exec(`drop table if exists users_next; ${usersTable('users_next')}`)
      db.exec(`insert into users_next(${keep.join(', ')}) select ${keep.join(', ')} from users`)
      db.exec('drop table users; alter table users_next rename to users')
    }
    db.exec('commit')
  } catch (e) {
    db.exec('rollback')
    throw e
  }
}

export function toUserRow(r: Record<string, unknown> | undefined | null): UserRow | undefined {
  if (!r) return undefined
  const active = r.active === undefined || r.active === null ? true : typeof r.active === 'boolean' ? r.active : Number(r.active) === 1
  const superadmin = r.role === 'pemerintah' && (typeof r.superadmin === 'boolean' ? r.superadmin : Number(r.superadmin ?? 0) === 1)
  return {
    id: Number(r.id),
    login: String(r.login),
    name: String(r.name),
    role: r.role as Role,
    program: (r.program as string | null) ?? null,
    nim: (r.nim as string | null) ?? null,
    agency: (r.agency as Agency | null) ?? null,
    wallet: (r.wallet as string | null) ?? null,
    superadmin,
    password_hash: String(r.password_hash),
    session_version: Number(r.session_version),
    created_at: String(r.created_at),
    active,
    created_by: (r.created_by as string | null) ?? null,
  }
}

export function assertNewUser(u: NewUser) {
  if ((u.role === 'admin' || u.role === 'dosen') && !u.program) throw new Error('akun kampus wajib punya prodi')
  if (u.role === 'mahasiswa' && (!u.program || !u.nim)) throw new Error('akun mahasiswa wajib punya prodi dan NIM')
  if (u.role === 'pemerintah' && !u.agency) throw new Error('akun pemerintah wajib punya lembaga')
  if (u.superadmin && u.role !== 'pemerintah') throw new Error('hanya akun pemerintah yang bisa menjadi superadmin')
}

const toUser = toUserRow

export function openDb(dataDir: string) {
  let path = ':memory:'
  if (dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true })
    path = join(dataDir, 'portal.db')
  }
  const db = new DatabaseSync(path)
  db.exec(`
    pragma journal_mode = wal;
    pragma busy_timeout = 5000;
    ${usersTable('users')}
    create table if not exists login_failures(key text not null, at integer not null);
    create index if not exists login_failures_key on login_failures(key, at);
    create table if not exists password_links(
      token_hash text primary key, user_id integer not null, purpose text not null check (purpose in ('setup', 'reset')),
      created_by text not null, created_at integer not null, expires_at integer not null, used_at integer);
    -- one address per context (diploma, card, fund, objection, payment, did) of a student's wallet; the link between
    -- them exists only here, never on-chain
    create table if not exists wallet_contexts(
      user_id integer not null, context text not null, address text not null, registered_at text not null,
      primary key (user_id, context));`)
  migrateUsers(db)
  // accounts made before staff management: everyone active, nobody recorded as creator
  const cols = (db.prepare('pragma table_info(users)').all() as { name: string }[]).map(c => c.name)
  if (!cols.includes('active')) db.exec('alter table users add column active integer not null default 1 check (active in (0, 1))')
  if (!cols.includes('created_by')) db.exec('alter table users add column created_by text')

  const byId = db.prepare('select * from users where id = ?')
  const byLogin = db.prepare('select * from users where login = ?')

  return {
    userById: (id: number) => toUser(byId.get(id) as Record<string, unknown> | undefined),
    userByLogin: (login: string) => toUser(byLogin.get(login.trim()) as Record<string, unknown> | undefined),
    /**
     * Where something of `context` goes for a student: the address of that context, or the account's wallet for an
     * account registered before per-context addresses existed (it keeps working, unlinkable only once re-registered).
     */
    walletOf: (program: string, nim: string, context: WalletContext) =>
      (
        db
          .prepare(
            `select coalesce(c.address, u.wallet) wallet from users u
              left join wallet_contexts c on c.user_id = u.id and c.context = ?
              where u.role = 'mahasiswa' and u.program = ? and u.nim = ?`,
          )
          .get(context, program, nim) as { wallet?: string | null } | undefined
      )?.wallet ?? null,
    /** walletOf by NIM alone (NIMs are unique across programs), for funders that only know the NIM. */
    walletByNim: (nim: string, context: WalletContext) =>
      (
        db
          .prepare(
            `select coalesce(c.address, u.wallet) wallet from users u
              left join wallet_contexts c on c.user_id = u.id and c.context = ?
              where u.role = 'mahasiswa' and upper(u.nim) = upper(?)`,
          )
          .get(context, nim.trim()) as { wallet?: string | null } | undefined
      )?.wallet ?? null,
    /** The per-context addresses registered on a student's account (empty for an account registered before them). */
    contextWallets(userId: number): Partial<Record<WalletContext, string>> {
      const rows = db.prepare('select context, address from wallet_contexts where user_id = ?').all(userId) as {
        context: string
        address: string
      }[]
      return Object.fromEntries(rows.filter(r => isWalletContext(r.context)).map(r => [r.context, r.address]))
    },
    /** Registers the wallet and every context address at once (each one proven by its own signature before this). */
    registerWallets(userId: number, wallet: string, contexts: Record<WalletContext, string>) {
      db.exec('begin immediate')
      try {
        db.prepare("update users set wallet = ? where id = ? and role = 'mahasiswa'").run(getAddress(wallet), userId)
        db.prepare('delete from wallet_contexts where user_id = ?').run(userId)
        const ins = db.prepare('insert into wallet_contexts(user_id, context, address, registered_at) values (?,?,?,?)')
        const at = new Date().toISOString()
        for (const c of WALLET_CONTEXTS) ins.run(userId, c, getAddress(contexts[c]), at)
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },

    createUser(u: NewUser) {
      assertNewUser(u)
      const res = db
        .prepare(
          'insert into users(login, name, role, program, nim, agency, wallet, superadmin, password_hash, created_at, created_by) values (?,?,?,?,?,?,?,?,?,?,?)',
        )
        .run(
          u.login.trim(),
          u.name,
          u.role,
          u.program ?? null,
          u.nim ?? null,
          u.agency ?? null,
          u.wallet ?? null,
          u.superadmin ? 1 : 0,
          u.passwordHash,
          new Date().toISOString(),
          u.createdBy ?? null,
        )
      return Number(res.lastInsertRowid)
    },

    /** Staff accounts (admin, dosen) of one program, oldest first. */
    staffOf: (program: string) =>
      (
        db.prepare("select * from users where program = ? and role in ('admin', 'dosen') order by id").all(program) as Record<
          string,
          unknown
        >[]
      ).map(r => toUser(r) as UserRow),
    /** Campus admin accounts of any program (the superadmin's onboarding view). */
    campusAdmins: () =>
      (db.prepare("select * from users where role = 'admin' order by program, id").all() as Record<string, unknown>[]).map(
        r => toUser(r) as UserRow,
      ),

    /** Deactivates or reactivates an account; either way every session of it ends. */
    setActive: (id: number, active: boolean) =>
      void db.prepare('update users set active = ?, session_version = session_version + 1 where id = ?').run(active ? 1 : 0, id),

    /**
     * A one-time link to set the account's password: the raw token (shown once, never stored) for a link that works for
     * `ttlSec`. Any earlier unused link of the account stops working.
     */
    createPasswordLink(
      userId: number,
      purpose: LinkPurpose,
      createdBy: string,
      now = Math.floor(Date.now() / 1000),
      ttlSec = PASSWORD_LINK_TTL_SEC,
    ) {
      const token = randomBytes(32).toString('base64url')
      db.exec('begin immediate')
      try {
        db.prepare('update password_links set used_at = ? where user_id = ? and used_at is null').run(now, userId)
        db.prepare('insert into password_links(token_hash, user_id, purpose, created_by, created_at, expires_at) values (?,?,?,?,?,?)').run(
          linkTokenHash(token),
          userId,
          purpose,
          createdBy,
          now,
          now + ttlSec,
        )
        db.exec('commit')
      } catch (e) {
        db.exec('rollback')
        throw e
      }
      return token
    },
    /** The account a link token is good for (unused, not expired, account active), without using it up. */
    passwordLink(token: string, now = Math.floor(Date.now() / 1000)) {
      const l = db
        .prepare('select * from password_links where token_hash = ? and used_at is null and expires_at > ?')
        .get(linkTokenHash(token), now) as { user_id: number; purpose: LinkPurpose; expires_at: number } | undefined
      const user = l ? toUser(byId.get(l.user_id) as Record<string, unknown> | undefined) : undefined
      return l && user?.active ? { user, purpose: l.purpose, expiresAt: l.expires_at } : null
    },
    /**
     * Sets the password with a link token, once: the link is used up and every session of the account ends. Null when
     * the token is unknown, used, expired, or the account is inactive.
     */
    consumePasswordLink(token: string, passwordHash: string, now = Math.floor(Date.now() / 1000)) {
      db.exec('begin immediate')
      try {
        const l = db
          .prepare('select * from password_links where token_hash = ? and used_at is null and expires_at > ?')
          .get(linkTokenHash(token), now) as { user_id: number } | undefined
        const user = l ? toUser(byId.get(l.user_id) as Record<string, unknown> | undefined) : undefined
        if (!l || !user?.active) {
          db.exec('rollback')
          return null
        }
        db.prepare('update password_links set used_at = ? where token_hash = ?').run(now, linkTokenHash(token))
        db.prepare('update users set password_hash = ?, session_version = session_version + 1 where id = ?').run(passwordHash, user.id)
        db.exec('commit')
        return toUser(byId.get(user.id) as Record<string, unknown>) as UserRow
      } catch (e) {
        db.exec('rollback')
        throw e
      }
    },
    /** When the account's current one-time link (if any) runs out; for "link sent, not used yet". */
    openLinkOf: (userId: number, now = Math.floor(Date.now() / 1000)) =>
      (db
        .prepare(
          'select purpose, expires_at from password_links where user_id = ? and used_at is null and expires_at > ? order by created_at desc',
        )
        .get(userId, now) as { purpose: LinkPurpose; expires_at: number } | undefined) ?? null,

    /** Revokes every session of the user. */
    bumpSessionVersion: (id: number) => void db.prepare('update users set session_version = session_version + 1 where id = ?').run(id),

    setPassword: (id: number, hash: string) =>
      void db.prepare('update users set password_hash = ?, session_version = session_version + 1 where id = ?').run(hash, id),

    count: () => (db.prepare('select count(*) n from users').get() as { n: number }).n,

    recordFailure(keys: string[], at: number) {
      const ins = db.prepare('insert into login_failures values (?, ?)')
      for (const k of keys) ins.run(k, at)
    },
    failures: (key: string, since: number) =>
      (db.prepare('select at from login_failures where key = ? and at > ?').all(key, since) as { at: number }[]).map(r => r.at),
    clearFailures: (key: string) => void db.prepare('delete from login_failures where key = ?').run(key),
    pruneFailures: (before: number) => void db.prepare('delete from login_failures where at <= ?').run(before),

    close: () => db.close(),
  }
}

export type PortalDb = ReturnType<typeof openDb>

/** Async portal database interface implemented by both local SQLite and cloud Supabase. */
export type PortalStore = {
  userById: (id: number) => Promise<UserRow | undefined>
  userByLogin: (login: string) => Promise<UserRow | undefined>
  walletOf: (program: string, nim: string, context: WalletContext) => Promise<string | null>
  walletByNim: (nim: string, context: WalletContext) => Promise<string | null>
  contextWallets: (userId: number) => Promise<Partial<Record<WalletContext, string>>>
  registerWallets: (userId: number, wallet: string, contexts: Record<WalletContext, string>) => Promise<void>
  createUser: (u: NewUser) => Promise<number>
  staffOf: (program: string) => Promise<UserRow[]>
  campusAdmins: () => Promise<UserRow[]>
  setActive: (id: number, active: boolean) => Promise<void>
  createPasswordLink: (userId: number, purpose: LinkPurpose, createdBy: string, now?: number, ttlSec?: number) => Promise<string>
  passwordLink: (token: string, now?: number) => Promise<{ user: UserRow; purpose: LinkPurpose; expiresAt: number } | null>
  consumePasswordLink: (token: string, passwordHash: string, now?: number) => Promise<UserRow | null>
  openLinkOf: (userId: number, now?: number) => Promise<{ purpose: LinkPurpose; expires_at: number } | null>
  bumpSessionVersion: (id: number) => Promise<void>
  setPassword: (id: number, hash: string) => Promise<void>
  count: () => Promise<number>
  recordFailure: (keys: string[], at: number) => Promise<void>
  failures: (key: string, since: number) => Promise<number[]>
  clearFailures: (key: string) => Promise<void>
  pruneFailures: (before: number) => Promise<void>
  close: () => void
}

/** Wraps the synchronous SQLite handle in the async PortalStore contract. */
export function wrapSqliteDb(db: PortalDb): PortalStore {
  return {
    userById: async id => db.userById(id),
    userByLogin: async login => db.userByLogin(login),
    walletOf: async (program, nim, context) => db.walletOf(program, nim, context),
    walletByNim: async (nim, context) => db.walletByNim(nim, context),
    contextWallets: async userId => db.contextWallets(userId),
    registerWallets: async (userId, wallet, contexts) => db.registerWallets(userId, wallet, contexts),
    createUser: async u => db.createUser(u),
    staffOf: async program => db.staffOf(program),
    campusAdmins: async () => db.campusAdmins(),
    setActive: async (id, active) => db.setActive(id, active),
    createPasswordLink: async (userId, purpose, createdBy, now, ttlSec) => db.createPasswordLink(userId, purpose, createdBy, now, ttlSec),
    passwordLink: async (token, now) => db.passwordLink(token, now),
    consumePasswordLink: async (token, passwordHash, now) => db.consumePasswordLink(token, passwordHash, now),
    openLinkOf: async (userId, now) => db.openLinkOf(userId, now),
    bumpSessionVersion: async id => db.bumpSessionVersion(id),
    setPassword: async (id, hash) => db.setPassword(id, hash),
    count: async () => db.count(),
    recordFailure: async (keys, at) => db.recordFailure(keys, at),
    failures: async (key, since) => db.failures(key, since),
    clearFailures: async key => db.clearFailures(key),
    pruneFailures: async before => db.pruneFailures(before),
    close: () => db.close(),
  }
}

/** Inserts the demo accounts that are missing; demo students get their per-context addresses as well. */
export function seedDemo(db: PortalDb, passwordHash: string) {
  for (const a of DEMO_ACCOUNTS) {
    if (!db.userByLogin(a.login)) db.createUser({ ...a, passwordHash })
    const u = db.userByLogin(a.login)
    const contexts = a.role === 'mahasiswa' && a.program ? demoContextWallets(a.login, a.program) : null
    // only while the account still has the demo wallet and nothing registered over it
    if (u && contexts && a.wallet && u.wallet === a.wallet && Object.keys(db.contextWallets(u.id)).length === 0)
      db.registerWallets(u.id, a.wallet, contexts)
  }
}

/** Async version of seedDemo for cloud stores such as Supabase. */
export async function seedDemoAsync(store: PortalStore, passwordHash: string) {
  for (const a of DEMO_ACCOUNTS) {
    let u = await store.userByLogin(a.login)
    if (!u) {
      try {
        await store.createUser({ ...a, passwordHash })
      } catch {
        // another serverless instance may have inserted this demo account concurrently
      }
      u = await store.userByLogin(a.login)
    }
    const contexts = a.role === 'mahasiswa' && a.program ? demoContextWallets(a.login, a.program) : null
    if (u && contexts && a.wallet && u.wallet === a.wallet && Object.keys(await store.contextWallets(u.id)).length === 0)
      await store.registerWallets(u.id, a.wallet, contexts)
  }
}
