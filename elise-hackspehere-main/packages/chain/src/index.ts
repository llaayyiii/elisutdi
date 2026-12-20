// Typed access to the ELISE contracts. Browser-safe; never reads keys: a service passes its own account.
import {
  type Abi,
  type Account,
  BaseError,
  type Chain,
  type ContractFunctionArgs,
  type ContractFunctionName,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  defineChain,
  type Hex,
  http,
  keccak256,
  type PublicClient,
  type Transport,
  toHex,
} from 'viem'

export * from './abi/index.ts'
export * from './explanation.ts'
export * from './governance.ts'
export * from './public-network.ts'
export * from './validators.ts'

/** Written by contracts/script/Deploy.s.sol:DeployConsortium (deployments/consortium-<chainId>.json). */
export type ConsortiumDeployment = {
  chainId: number
  council: Hex
  anchor: Hex
  sbt: Hex
  did: Hex
  payments: Hex
  documents: Hex
  fund: Hex
  fees: Hex
  objections: Hex
  /** StudentCardRegistry (digital KTM) */
  cards: Hex
  guardian: Hex
  councilGov: Hex[]
  councilCampus: Hex[]
  councilDelay: number
  /** GovernanceCouncil.minDelay: the timelock floor no proposal can go below (absent in deployments made before it existed) */
  councilMinDelay?: number
  programCodes: string[]
  programIssuers: Hex[]
}

/** Written by DeployPublic (deployments/public-<chainId>.json). */
export type PublicDeployment = { chainId: number; council: Hex; anchorRegistry: Hex }

/** Same as Deploy.s.sol: keccak256(bytes(code)). */
export const programIdOf = (code: string): Hex => keccak256(toHex(code))

export const chainFor = (chainId: number, rpcUrl: string, name = `elise-${chainId}`): Chain =>
  defineChain({ id: chainId, name, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } })

export type Connection = { chain: Chain; client: PublicClient }

/**
 * viem's http transport, except that `eth_getBlockByNumber` for a block tag (`latest`, `safe`, …) that answers null is
 * asked again a few times. Besu can briefly answer null for the head while it imports a block, which viem turns into
 * "Block could not be found"; anvil never does. A null for an explicit block number is returned as is.
 */
export function rpcTransport(rpcUrl: string): Transport {
  const base = http(rpcUrl)
  return (opts => {
    const t = base(opts)
    const request = (async (args: { method: string; params?: unknown }) => {
      const tag = Array.isArray(args.params) && typeof args.params[0] === 'string' && !args.params[0].startsWith('0x')
      for (let attempt = 0; ; attempt++) {
        const result = await t.request(args as never)
        if (result !== null || args.method !== 'eth_getBlockByNumber' || !tag || attempt >= 10) return result
        await new Promise(r => setTimeout(r, 100))
      }
    }) as typeof t.request
    return { ...t, request }
  }) as Transport
}

export function connect(rpcUrl: string, chainId: number): Connection {
  const chain = chainFor(chainId, rpcUrl)
  return { chain, client: createPublicClient({ chain, transport: rpcTransport(rpcUrl) }) as PublicClient }
}

/** One queue per sender (chain, RPC, account) in this process: its writes go out one after another. */
const senders = new Map<string, Promise<unknown>>()

function inTurn<T>(key: string, job: () => Promise<T>): Promise<T> {
  const tail = senders.get(key) ?? Promise.resolve()
  const run = tail.then(job, job)
  const settled = run.then(
    () => undefined,
    () => undefined,
  )
  senders.set(key, settled)
  void settled.then(() => {
    if (senders.get(key) === settled) senders.delete(key)
  })
  return run
}

/**
 * Simulate, then send and wait for the receipt. Simulating first means a contract revert surfaces as its
 * error name (see `revertName`) before any gas is spent.
 *
 * Every write of one account on one chain in this process is serialized, whichever module sends it, so two
 * writers holding the same key (e.g. a campus's reports, diplomas and payment book) never pick the same nonce.
 */
export function send<const abi extends Abi, name extends ContractFunctionName<abi, 'nonpayable' | 'payable'>>(
  conn: Connection,
  account: Account,
  call: {
    address: Hex
    abi: abi
    functionName: name
    args: ContractFunctionArgs<abi, 'nonpayable' | 'payable', name>
    /** bytes appended after the encoded call (ignored by the contract, kept in the transaction, e.g. a reason hash) */
    dataSuffix?: Hex
  },
  opts: SendOptions = {},
) {
  const key = `${conn.chain.id}:${conn.chain.rpcUrls.default.http[0]}:${account.address.toLowerCase()}`
  return inTurn(key, () => sendNow(conn, account, call, opts))
}

export type SendOptions = {
  /** how long to wait for the receipt (viem's default otherwise); a public L2 may need a minute or two under load */
  receiptTimeoutMs?: number
  /** called with the hash as soon as the node accepted the transaction, before waiting for its receipt */
  onSent?: (hash: Hex) => void
}

async function sendNow<const abi extends Abi, name extends ContractFunctionName<abi, 'nonpayable' | 'payable'>>(
  conn: Connection,
  account: Account,
  call: { address: Hex; abi: abi; functionName: name; args: ContractFunctionArgs<abi, 'nonpayable' | 'payable', name>; dataSuffix?: Hex },
  opts: SendOptions,
) {
  const wallet = createWalletClient({ account, chain: conn.chain, transport: http(conn.chain.rpcUrls.default.http[0]) })
  // viem's generic overloads don't narrow through this wrapper; the call shape is checked by the signature above
  const { request } = await conn.client.simulateContract({ ...call, account } as never)
  // Headroom over the estimate: another party's transaction can land first and send this call down a costlier path
  // (e.g. the second reveal of a round also settles its status), which would otherwise run out of gas on-chain.
  const gas = await conn.client.estimateContractGas({ ...call, account } as never)
  const hash = await wallet.writeContract({ ...(request as object), gas: gas + gas / 2n } as never)
  opts.onSent?.(hash)
  const receipt = await conn.client.waitForTransactionReceipt({
    hash,
    ...(opts.receiptTimeoutMs ? { timeout: opts.receiptTimeoutMs } : {}),
  })
  if (receipt.status !== 'success') throw new Error(`${String(call.functionName)} reverted in ${hash}`)
  return { hash, receipt }
}

/** The custom error name of a contract revert (e.g. "NotSealedByBoth"), or undefined for other failures. */
export function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined
  const reverted = e.walk(x => x instanceof ContractFunctionRevertedError)
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined
}

export const STATUS = ['MENUNGGU', 'SELARAS', 'SELISIH'] as const

/** StudentCardRegistry.State, in enum order. */
export const CARD_STATE = ['TIDAK_ADA', 'AKTIF', 'KEDALUWARSA', 'DICABUT', 'DIGANTIKAN'] as const
export type CardState = (typeof CARD_STATE)[number]
export type Status = (typeof STATUS)[number]

/** ObjectionRegistry.State, in enum order. */
export const OBJECTION_STATE = ['NONE', 'FILED', 'RESPONDED', 'ESCALATED', 'RESOLVED'] as const
export type ObjectionState = (typeof OBJECTION_STATE)[number]
/**
 * How long an open objection may wait for its next step before it counts as overdue (14 days). The contract has no
 * deadline; this is the service level campuses and PDDikti are held to, measured from the objection's last update.
 */
export const OBJECTION_SLA_SEC = 14 * 24 * 3600
export const objectionOverdue = (state: ObjectionState, updatedAt: number, now: number) =>
  (state === 'FILED' || state === 'RESPONDED' || state === 'ESCALATED') && now - updatedAt > OBJECTION_SLA_SEC
