// Who holds which key in local runs. Every key here is one of anvil's well-known development keys (mnemonic
// "test test … junk"): public knowledge, for local chains only, never for a real network.
import { programIdOf } from '@elise/chain'
import { contextPrivateKey, type WalletContext } from '@elise/hashing/contexts'
import { type Hex, toHex } from 'viem'
import { mnemonicToAccount, privateKeyToAccount } from 'viem/accounts'

export const DEV_MNEMONIC = 'test test test test test test test test test test test junk'

/** Private key of the dev account at `index` (anvil funds #0–#9 by default, more with --accounts). */
export function devKey(index: number): Hex {
  const key = mnemonicToAccount(DEV_MNEMONIC, { addressIndex: index }).getHdKey().privateKey
  if (!key) throw new Error(`kunci dev #${index} tidak bisa diturunkan`)
  return toHex(key)
}

export const addr = (key: Hex) => privateKeyToAccount(key).address

/** One key per party; each service is started with only its own. */
export const KEYS = {
  deployer: '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', // #0, holds nothing after the deploy
  campusA: '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', // #1, issuer of KSA
  pddikti: '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', // #2, AUTHORITY
  campusB: '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6', // #3, issuer of KSB
  anchorer: '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a', // #4, ANCHORER on the public chain
  relayer: '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba', // #5, identity relayer (gas only, no role)
  bank: '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e', // #6, BANK
  puslapdik: '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356', // #7, FUNDER (KIP Kuliah)
  pemprov: '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97', // #8, FUNDER (provincial scholarship)
} as const satisfies Record<string, Hex>

/**
 * Governance: one superadmin (Kemdikti), dev account #10, distinct from every service key. It is the only member of
 * both councils (consortium and public chain, requiredGov 1, requiredCampus 0) and the anchor's guardian; only
 * services/governance holds its key.
 */
export const GOVERNANCE = { superadmin: 10 } as const
export const superadminKey = () => devKey(GOVERNANCE.superadmin)

/** A second partner bank (dev account #11) that the demo's queued proposal would onboard; it runs no service. */
export const SECOND_BANK_INDEX = 11

/** Council timelock in local runs (7 days intended in production): long enough to watch, short enough for a demo. */
export const COUNCIL_DELAY_SEC = 120

/**
 * Education-fund funders, one funder service each (services/kip-service holding only that funder's key). Each reads
 * agreed reports through its own read-only Feeder account and orders payouts with its own bank client key.
 */
export const FUNDERS = [
  { code: 'PUSLAPDIK', name: 'Puslapdik Kemdikti', key: KEYS.puslapdik, feeder: 'PUSLAPDIK', bankClient: 'puslapdik', agency: 'PUSLAPDIK' },
  {
    code: 'PEMPROV',
    name: 'Pemerintah Provinsi (simulasi)',
    key: KEYS.pemprov,
    feeder: 'PEMPROV',
    bankClient: 'pemprov',
    agency: 'PEMPROV',
  },
] as const

/** Wallet of the demo graduate (dev account #16). */
export const HOLDER_INDEX = 16

/** Wallets the demo students registered (dev accounts #16–#20, the same addresses as the portal's demo accounts). */
export const STUDENT_WALLET_INDEX: Readonly<Record<string, number>> = {
  '2305110002': HOLDER_INDEX, // Siti Rahmawati
  '2305110001': 17, // Ahmad Fauzi
  '2305110003': 18, // Dimas Pratama
  '2307120001': 19, // Putri Lestari
  '2307120002': 20, // Bagus Saputra
}

export const KSA = 'KSA/S1-INFORMATIKA'
export const KSB = 'KSB/S1-SISTEM-INFORMASI'

/**
 * A demo student's key for one context (diploma, card, fund, objection, payment, did): derived from their dev wallet
 * exactly as the portal's demo wallet derives it in the browser (contextPrivateKey with the student's program), so
 * what the story sends to these addresses is what the student finds and signs for in the portal.
 */
export function studentKey(nim: string, context: WalletContext): Hex {
  const index = STUDENT_WALLET_INDEX[nim]
  if (index === undefined) throw new Error(`dompet demo ${nim} tidak ada`)
  return contextPrivateKey(devKey(index), context, programIdOf(nim.startsWith('23071') ? KSB : KSA))
}

export type Program = { code: string; key: Hex; campus: string; prodi: string; title: string }
export const PROGRAMS: readonly Program[] = [
  { code: KSA, key: KEYS.campusA, campus: 'Kampus Simulasi A', prodi: 'S1 Informatika', title: 'Sarjana Komputer (S1 Informatika)' },
  {
    code: KSB,
    key: KEYS.campusB,
    campus: 'Kampus Simulasi B',
    prodi: 'S1 Sistem Informasi',
    title: 'Sarjana Komputer (S1 Sistem Informasi)',
  },
]

/** {code: {campus, prodi}} for the verifier's config.json. */
export const programNames = () => Object.fromEntries(PROGRAMS.map(p => [p.code, { campus: p.campus, prodi: p.prodi }]))
