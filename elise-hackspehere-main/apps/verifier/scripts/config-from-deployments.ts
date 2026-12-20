// config.json for the verifier from the JSON files Deploy.s.sol writes (contracts/deployments/*.json).
// Pure: the caller reads the files and supplies the RPC URLs the public will use.
import { type ConsortiumDeployment, type PinnedValidator, type PublicDeployment, programIdOf } from '@elise/chain'
import { parseConfig, type VerifierConfig } from '../src/lib/config.ts'

export type ProgramNames = Record<string, { campus: string; prodi: string }>

const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase())

/** "KSA/S1-INFORMATIKA" → {campus: "KSA", prodi: "S1 Informatika"} when no name is given. */
export function defaultNames(code: string) {
  const [campus = code, ...rest] = code.split('/')
  const prodi = rest.join('/').replaceAll('-', ' ').trim()
  return { campus, prodi: prodi ? titleCase(prodi).replace(/^S(\d)/i, 'S$1') : code }
}

export function configFromDeployments(
  consortium: ConsortiumDeployment,
  pub: PublicDeployment,
  opts: {
    consortiumRpc: string
    publicRpc: string
    names?: ProgramNames
    portalUrl?: string
    explainUrl?: string
    /** name and explorer of the public chain (from docs/deployments/<network>.json); omitted for a local anvil */
    publicNetwork?: { name: string | null; explorer: string | null }
    /** the consortium's QBFT validators the verifier pins for seal checks; omitted for an anvil consortium */
    validators?: PinnedValidator[]
  },
): VerifierConfig {
  return parseConfig({
    consortiumRpc: opts.consortiumRpc,
    consortiumChainId: consortium.chainId,
    publicRpc: opts.publicRpc,
    publicChainId: pub.chainId,
    sbt: consortium.sbt,
    anchor: consortium.anchor,
    documents: consortium.documents,
    anchorRegistry: pub.anchorRegistry,
    payments: consortium.payments,
    fund: consortium.fund,
    cards: consortium.cards,
    ...(opts.portalUrl ? { portalUrl: opts.portalUrl } : {}),
    ...(opts.publicNetwork?.name ? { publicName: opts.publicNetwork.name } : {}),
    ...(opts.publicNetwork?.explorer ? { publicExplorer: opts.publicNetwork.explorer } : {}),
    ...(opts.explainUrl ? { explainUrl: opts.explainUrl } : {}),
    programs: consortium.programCodes.map(code => ({ programId: programIdOf(code), ...(opts.names?.[code] ?? defaultNames(code)) })),
    ...(opts.validators?.length ? { validators: opts.validators } : {}),
  })
}
