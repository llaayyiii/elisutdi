// Runtime network configuration. The same static build works on any network: the page reads `config.json`
// from its own origin (written by scripts/write-config.ts from contracts/deployments/*.json).
import { type PinnedValidator, parseValidators } from '@elise/chain'
import { type Hex, isAddress } from 'viem'
import { createT, type Locale } from './i18n.ts'

export type Program = { programId: Hex; campus: string; prodi: string }

export type VerifierConfig = {
  consortiumRpc: string
  consortiumChainId: number
  publicRpc: string
  publicChainId: number
  sbt: Hex
  anchor: Hex
  documents: Hex
  anchorRegistry: Hex
  /** PaymentLedger and EducationFund, for kwitansi; null in a config.json written before they were listed */
  payments: Hex | null
  fund: Hex | null
  /** StudentCardRegistry, for KTM; null in a config.json written before it existed */
  cards: Hex | null
  /** the portal, whose public /transparansi page lists every governance decision; null when not given */
  portalUrl: string | null
  /** what people call the public chain ("Base Sepolia"); null = "jaringan publik" (e.g. a local anvil) */
  publicName: string | null
  /** block explorer of the public chain (https://sepolia.basescan.org), for links to the anchor transaction; null = none */
  publicExplorer: string | null
  /** services/ai-assistant, for the optional "Jelaskan hasil ini / Explain this result"; null hides the button */
  explainUrl: string | null
  programs: Program[]
  /**
   * The consortium's QBFT validators with their institutions (docs/deployments/consortium/validators.json). Block seals
   * are checked against this list only; empty = no pinned set (a development chain), seals are not checked.
   */
  validators: PinnedValidator[]
}

const isUrl = (v: unknown): v is string => {
  if (typeof v !== 'string') return false
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol)
  } catch {
    return false
  }
}
const isChainId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0
const isAddr = (v: unknown): v is Hex => typeof v === 'string' && isAddress(v, { strict: false })
const isId = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v)

/** Validates a parsed config.json. Throws a message naming every bad field. */
export function parseConfig(raw: unknown): VerifierConfig {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const bad: string[] = []
  for (const k of ['consortiumRpc', 'publicRpc']) if (!isUrl(c[k])) bad.push(k)
  for (const k of ['consortiumChainId', 'publicChainId']) if (!isChainId(c[k])) bad.push(k)
  for (const k of ['sbt', 'anchor', 'documents', 'anchorRegistry']) if (!isAddr(c[k])) bad.push(k)
  for (const k of ['payments', 'fund', 'cards']) if (c[k] !== undefined && c[k] !== null && !isAddr(c[k])) bad.push(k)
  if (c.portalUrl !== undefined && c.portalUrl !== null && !isUrl(c.portalUrl)) bad.push('portalUrl')
  if (c.publicExplorer !== undefined && c.publicExplorer !== null && !isUrl(c.publicExplorer)) bad.push('publicExplorer')
  if (c.publicName !== undefined && c.publicName !== null && (typeof c.publicName !== 'string' || c.publicName.length > 60))
    bad.push('publicName')
  if (c.explainUrl !== undefined && c.explainUrl !== null && !isUrl(c.explainUrl)) bad.push('explainUrl')
  const programs = c.programs ?? []
  if (
    !Array.isArray(programs) ||
    !programs.every(p => p && isId(p.programId) && typeof p.campus === 'string' && typeof p.prodi === 'string')
  )
    bad.push('programs')
  let validators: PinnedValidator[] = []
  if (c.validators !== undefined && c.validators !== null)
    try {
      validators = parseValidators(c.validators)
    } catch {
      bad.push('validators')
    }
  if (bad.length) throw new Error(`config.json is invalid: ${bad.join(', ')}`)
  return {
    consortiumRpc: c.consortiumRpc as string,
    consortiumChainId: c.consortiumChainId as number,
    publicRpc: c.publicRpc as string,
    publicChainId: c.publicChainId as number,
    sbt: c.sbt as Hex,
    anchor: c.anchor as Hex,
    documents: c.documents as Hex,
    anchorRegistry: c.anchorRegistry as Hex,
    payments: (c.payments as Hex | undefined) ?? null,
    fund: (c.fund as Hex | undefined) ?? null,
    cards: (c.cards as Hex | undefined) ?? null,
    portalUrl: typeof c.portalUrl === 'string' ? c.portalUrl.replace(/\/+$/, '') : null,
    publicName: typeof c.publicName === 'string' && c.publicName.trim() ? c.publicName.trim() : null,
    publicExplorer: typeof c.publicExplorer === 'string' ? c.publicExplorer.replace(/\/+$/, '') : null,
    explainUrl: typeof c.explainUrl === 'string' ? c.explainUrl.replace(/\/+$/, '') : null,
    programs: (programs as Program[]).map(p => ({ programId: p.programId, campus: p.campus, prodi: p.prodi })),
    validators,
  }
}

export const findProgram = (cfg: Pick<VerifierConfig, 'programs'>, programId: string) =>
  cfg.programs.find(p => p.programId.toLowerCase() === programId.toLowerCase())

/** "Kampus · Prodi", or a shortened programId when the network config does not name it. */
export function programLabel(cfg: Pick<VerifierConfig, 'programs'>, programId: string, locale: Locale = 'en') {
  const p = findProgram(cfg, programId)
  return p
    ? `${p.campus} · ${p.prodi}`
    : createT(locale)('format.programUnknown', { id: `${programId.slice(0, 10)}…${programId.slice(-6)}` })
}

export async function loadConfig(root: string): Promise<VerifierConfig> {
  let res: Response
  try {
    res = await fetch(`${root}config.json`, { cache: 'no-store' })
  } catch {
    throw new Error('config.json could not be loaded')
  }
  if (!res.ok) throw new Error(`config.json could not be loaded (HTTP ${res.status})`)
  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    throw new Error('config.json is not JSON')
  }
  return parseConfig(raw)
}
