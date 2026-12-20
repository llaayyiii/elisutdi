// The student's wallet as the portal knows it: only public addresses. Registering an address takes a signature
// from that wallet over this message, so nobody can point a student's refunds or funds at an address they don't hold.
// Next to the wallet itself, the browser derives one address per context (diploma, KTM, scholarships, objections,
// refunds, DID; see @elise/hashing/contexts) and registers each with a signature by that context's own key, so the
// services write each context to its own address and nothing on-chain links them. Pure, shared by the browser
// (signing) and the server (checking).
import type { WalletContext } from '@elise/hashing/contexts'

/** How long a registration signature is accepted after it was made. */
export const WALLET_MESSAGE_TTL_SEC = 300

export const walletMessage = (login: string, address: string, issuedAt: number) =>
  `ELISE: daftarkan dompet ${address} untuk akun ${login}\nWaktu: ${issuedAt}`

/** What the key of one context signs to register its address on the account. */
export const contextWalletMessage = (login: string, context: WalletContext, address: string, issuedAt: number) =>
  `ELISE: daftarkan alamat ${context} ${address} untuk akun ${login}\nWaktu: ${issuedAt}`

/** Browser storage key of the demo wallet of one account. */
export const demoWalletKey = (login: string) => `elise.dompet-demo.v1.${login}`

/** Browser storage key of the wallet the student chose on this browser when both are offered (demo mode with Privy). */
export const walletChoiceKey = (login: string) => `elise.dompet-pilihan.v1.${login}`

/**
 * Which wallet signs for the student: `privy` (an embedded wallet behind the student's email, from Privy) when the
 * portal has a Privy App ID, otherwise the demo wallet in this browser. With ELISE_DEMO=1 the student may still pick
 * the demo wallet (e.g. when this origin isn't allowed in the Privy app, or to use the demo story's dev keys).
 */
export type WalletKind = 'privy' | 'demo'

export function walletKind(input: { privyAppId: string | null; demo: boolean; choice: WalletKind | null }): WalletKind {
  if (!input.privyAppId) return 'demo'
  return input.demo && input.choice === 'demo' ? 'demo' : 'privy'
}

/**
 * Whether the Privy app lets this page's origin use it, from the `allowed_domains` of the app's public config (the
 * same document the Privy SDK loads). An empty or missing list means Privy doesn't restrict origins: allowed.
 * Entries may use `*` for one subdomain level, e.g. `https://*.example.id`.
 */
export function privyOriginAllowed(allowedDomains: unknown, origin: string): boolean {
  if (!Array.isArray(allowedDomains) || allowedDomains.length === 0) return true
  const want = origin.replace(/\/+$/, '').toLowerCase()
  return allowedDomains.some(d => {
    if (typeof d !== 'string') return false
    const entry = d.trim().replace(/\/+$/, '').toLowerCase()
    if (!entry.includes('*')) return entry === want
    const re = new RegExp(
      `^${entry
        .split('*')
        .map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^./]+')}$`,
    )
    return re.test(want)
  })
}
