// Portal configuration from the environment. Read lazily (at request time), never at build time.
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export type CampusService = { program: string; url: string; secret: string; campus: string; prodi: string }
export type Service = { url: string; secret: string }
/** One education-fund funder's own service (services/kip-service with that funder's key). */
export type FundService = Service & { code: string; name: string; agency: string | null }

export type Config = {
  sessionSecret: string
  dataDir: string
  demo: boolean
  demoPassword: string
  cookieSecure: boolean
  campuses: CampusService[]
  attester: Service | null
  /** the partner bank's own service (bank-gateway): settlements, refunds, the audit view */
  bankGateway: Service | null
  /** one service per funder (Puslapdik for KIP Kuliah, a province, a foundation …), each holding only its own key */
  funds: FundService[]
  /** the partner bank's customer-facing API (in the demo: mocks/bank), where a student pays a virtual account */
  bankUrl: string | null
  /** the identity operator's relayer (services/identity-relayer): NIK binding to the student's DID */
  identity: Service | null
  /** Kemdikti's governance service (services/governance): council proposals and the published reasons */
  governance: Service | null
  /** services/ai-assistant: document check, student assistant, plain-language data questions (holds no key) */
  ai: Service | null
  /** the web2 security-scan front door (services/scanner), which drives the ELISE scan engine */
  scanner: Service | null
  /** services/verify-api: employer verification API; the portal manages its keys (superadmin) */
  verifyApi: Service | null
  verifierUrl: string
  /** Privy App ID (public): the student's wallet is a Privy embedded wallet; null = the demo wallet in the browser */
  privyAppId: string | null
  chain: { rpcUrl: string; chainId: number; deployment: string } | null
  semesters: number[]
  /** the public chain consortium blocks are anchored to (read-only, for /transparansi); null when not configured */
  publicChain: PublicChainConfig | null
  /** Supabase cloud database (PostgREST + service role / secret key); null falls back to local SQLite */
  supabase: SupabaseConfig | null
}

export type PublicChainConfig = { rpcUrl: string; chainId: number; deployment: string; name: string | null; explorer: string | null }
export type SupabaseConfig = { url: string; serviceKey: string }

function supabaseOf(env: Record<string, string | undefined>): SupabaseConfig | null {
  const url = env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || env.SUPABASE_SECRET_KEY?.trim()
  if (!url && !serviceKey) return null
  if (!url) throw new Error('SUPABASE_URL belum di-set')
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY (atau SUPABASE_SECRET_KEY) belum di-set')
  if (!/^https?:\/\//i.test(url)) throw new Error('SUPABASE_URL harus diawali https:// atau http://')
  return { url: trimSlash(url), serviceKey }
}

function publicChainOf(env: Record<string, string | undefined>): PublicChainConfig | null {
  const rpcUrl = env.PUBLIC_RPC_URL?.trim()
  if (!rpcUrl) return null
  const chainId = Number(need(env, 'PUBLIC_CHAIN_ID'))
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('PUBLIC_CHAIN_ID tidak valid')
  return {
    rpcUrl,
    chainId,
    deployment: need(env, 'PUBLIC_DEPLOYMENT'),
    name: env.PUBLIC_NETWORK_NAME?.trim() || null,
    explorer: env.PUBLIC_EXPLORER_URL?.trim() ? trimSlash(env.PUBLIC_EXPLORER_URL.trim()) : null,
  }
}

const trimSlash = (u: string) => u.replace(/\/+$/, '')

function need(env: Record<string, string | undefined>, key: string) {
  const v = env[key]?.trim()
  if (!v) throw new Error(`${key} belum di-set`)
  return v
}

function secretOf(value: string, key: string) {
  if (value.length < 32) throw new Error(`${key} minimal 32 karakter`)
  return value
}

const VERCEL_FALLBACK_KEY = '__eliseVercelSessionSecret'
function sessionSecretOf(env: Record<string, string | undefined>) {
  const configured = env.ELISE_SESSION_SECRET?.trim()
  if (configured) return secretOf(configured, 'ELISE_SESSION_SECRET')
  if (env.VERCEL === '1') {
    const store = globalThis as Record<string, unknown>
    if (typeof store[VERCEL_FALLBACK_KEY] !== 'string') {
      store[VERCEL_FALLBACK_KEY] = randomBytes(32).toString('hex')
      console.warn(
        '[elise] ELISE_SESSION_SECRET is not set on Vercel; using an ephemeral per-instance secret. Set ELISE_SESSION_SECRET (>= 32 chars) in Vercel Environment Variables for persistent sessions.',
      )
    }
    return store[VERCEL_FALLBACK_KEY] as string
  }
  return secretOf(need(env, 'ELISE_SESSION_SECRET'), 'ELISE_SESSION_SECRET')
}

/** Display names when none are configured: "KSA/S1-INFORMATIKA" → campus "KSA", prodi "S1 INFORMATIKA". */
const namesOf = (program: string) => {
  const [campus = program, prodi = program] = program.split('/')
  return { campus, prodi: prodi.replaceAll('-', ' ') }
}

/** A Privy App ID is public (it ships to the browser), but a malformed one would only fail later inside the modal. */
function privyAppIdOf(raw: string | undefined) {
  const v = raw?.trim()
  if (!v) return null
  if (!/^[a-z0-9]{8,64}$/i.test(v)) throw new Error('PRIVY_APP_ID tidak valid (huruf dan angka dari dasbor Privy)')
  return v
}

function parseFunds(raw: string | undefined): FundService[] {
  if (!raw?.trim()) return []
  let parsed: Record<string, { url?: string; secret?: string; name?: string; agency?: string }>
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('FUND_SERVICES harus JSON {"<kode pemberi dana>": {"url": …, "secret": …, "name": …}}')
  }
  return Object.entries(parsed).map(([code, f]) => {
    if (!f?.url || !f.secret) throw new Error(`FUND_SERVICES ${code}: url dan secret wajib`)
    return {
      code,
      url: trimSlash(f.url),
      secret: secretOf(f.secret, `FUND_SERVICES ${code}.secret`),
      name: f.name ?? code,
      agency: f.agency ?? null,
    }
  })
}

export function parseConfig(env: Record<string, string | undefined>): Config {
  let campuses: CampusService[] = []
  const raw = env.CAMPUS_SERVICES?.trim()
  if (raw) {
    let parsed: Record<string, { url?: string; secret?: string; campus?: string; prodi?: string }>
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new Error('CAMPUS_SERVICES harus JSON {"<kode prodi>": {"url": …, "secret": …}}')
    }
    campuses = Object.entries(parsed).map(([program, c]) => {
      if (!c?.url || !c.secret) throw new Error(`CAMPUS_SERVICES ${program}: url dan secret wajib`)
      const names = namesOf(program)
      return {
        program,
        url: trimSlash(c.url),
        secret: secretOf(c.secret, `CAMPUS_SERVICES ${program}.secret`),
        campus: c.campus ?? names.campus,
        prodi: c.prodi ?? names.prodi,
      }
    })
  }
  const attesterUrl = env.ATTESTER_URL?.trim()
  const service = (urlKey: string, secretKey: string): Service | null => {
    const url = env[urlKey]?.trim()
    return url ? { url: trimSlash(url), secret: secretOf(need(env, secretKey), secretKey) } : null
  }
  const bankUrl = env.BANK_URL?.trim()
  const rpcUrl = env.CONSORTIUM_RPC_URL?.trim()
  const semesters = (env.ELISE_SEMESTERS?.trim() || '20242,20251')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isInteger(n) && n > 0)
    .sort((a, b) => a - b)
  const onVercel = env.VERCEL === '1'
  const demo = env.ELISE_DEMO ? env.ELISE_DEMO === '1' : onVercel
  const vercelHost = env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || env.VERCEL_URL?.trim()
  const defaultVerifier = onVercel
    ? demo
      ? `https://${vercelHost || 'elisutdi.vercel.app'}/verifikasi`
      : 'https://verify.utdi.me'
    : 'http://127.0.0.1:5173'
  return {
    sessionSecret: sessionSecretOf(env),
    dataDir: env.ELISE_DATA_DIR?.trim() || (onVercel ? join(tmpdir(), 'elise-data') : '.data'),
    // Default to demo mode on Vercel when ELISE_DEMO is unset so demo accounts are seeded and shown on /masuk.
    // Set ELISE_DEMO=0 explicitly in Vercel Environment Variables to disable it.
    demo,
    demoPassword: env.ELISE_DEMO_PASSWORD?.trim() || 'elise2026',
    cookieSecure: env.ELISE_COOKIE_SECURE ? env.ELISE_COOKIE_SECURE === '1' : env.NODE_ENV === 'production',
    campuses,
    attester: attesterUrl ? { url: trimSlash(attesterUrl), secret: secretOf(need(env, 'ATTESTER_SECRET'), 'ATTESTER_SECRET') } : null,
    bankGateway: service('BANK_GATEWAY_URL', 'BANK_GATEWAY_SECRET'),
    funds: parseFunds(env.FUND_SERVICES),
    bankUrl: bankUrl ? trimSlash(bankUrl) : null,
    identity: service('IDENTITY_RELAYER_URL', 'IDENTITY_RELAYER_SECRET'),
    governance: service('GOVERNANCE_URL', 'GOVERNANCE_SECRET'),
    ai: service('AI_ASSISTANT_URL', 'AI_ASSISTANT_SECRET'),
    scanner: service('SCANNER_URL', 'SCANNER_SECRET'),
    verifyApi: service('VERIFY_API_URL', 'VERIFY_API_SECRET'),
    verifierUrl: `${trimSlash(env.VERIFIER_URL?.trim() || defaultVerifier)}/`,
    privyAppId: privyAppIdOf(env.PRIVY_APP_ID),
    chain: rpcUrl ? { rpcUrl, chainId: Number(need(env, 'CONSORTIUM_CHAIN_ID')), deployment: need(env, 'CONSORTIUM_DEPLOYMENT') } : null,
    semesters,
    publicChain: publicChainOf(env),
    supabase: supabaseOf(env),
  }
}

let cached: Config | undefined
export const config = () => (cached ??= parseConfig(process.env))

export const campusOf = (program: string | null | undefined) => config().campuses.find(c => c.program === program) ?? null
export const programName = (program: string) => {
  const c = campusOf(program)
  return c ? `${c.campus} · ${c.prodi}` : program
}
