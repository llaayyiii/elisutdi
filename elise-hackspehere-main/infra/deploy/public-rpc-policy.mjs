// What the public, read-only consortium RPC (<verifier origin>/rpc, served by public-shim.mjs) lets through.
//
// The proxy exists for one client: the browser verifier (apps/verifier). Everything it sends to the consortium is
// listed here and nothing else passes, so a stranger who learns a student's wallet address can't use the proxy to
// read that student's KIP disbursements, objections, refunds or DID attributes:
//
//   eth_call      only to a known ELISE contract and only with a selector the verifier itself calls
//                 (packages/credentials/src/reads.ts); no state or block overrides
//   eth_getProof  for the records @elise/stateproof proves against the anchor: DiplomaSBT, StudentCardRegistry,
//                 AcademicAnchor and DocumentRegistry (their data is readable through the calls above anyway), and
//                 PaymentLedger / EducationFund only at the slots of a key the same client just read with eth_call
//                 (entry/refund/disbursement/funds): those keys are salted hashes only the holder of a kwitansi can
//                 compute, and a raw proof elsewhere would let anyone walk the ledger's receipt list
//   eth_getBlockByNumber / eth_getBlockByHash  headers only (hydrated = false): full blocks would expose every
//                 transaction's calldata
//   eth_chainId, net_version, eth_blockNumber
//
// Not allowed at all: eth_getLogs (the verifier never reads consortium events; topics can carry wallet addresses),
// eth_getStorageAt (raw storage of any contract), eth_getBalance, transaction and receipt lookups (calldata), and of
// course every write (eth_sendRawTransaction: the consortium's demo keys are public).
//
// The allowed calls with the contract each goes to. Selectors are the first 4 bytes of keccak256(signature);
// test/public-rpc-policy.test.mjs checks every one against the ABIs in packages/chain, so a renamed function fails
// the test instead of silently breaking the public verifier.
// the slot arithmetic @elise/stateproof proves with, so the proxy allows exactly the slots the verifier asks for
import { disbursementSlots, fundNameSlot, ledgerSlots } from '../../packages/stateproof/src/index.ts'

export const CALLS = {
  // AcademicAnchor: grade proofs, diploma sources, KTM basis semester
  anchor: {
    '0xf8ba3a65': 'programIssuer(bytes32)',
    '0xd769a8b1': 'history(bytes32,uint32)',
    '0x6921f3f6': 'alignedRoot(bytes32,uint32)',
    '0x1b8d930f': 'status(bytes32,uint32)',
    '0x39f6b6d9': 'verifyRecord(bytes32,uint32,(bytes32,string,uint8,string,uint16,uint32),bytes32[])',
  },
  // DiplomaSBT: the diploma a shared link names
  sbt: {
    '0xa9a15570': 'credential(uint256)',
    '0x6352211e': 'ownerOf(uint256)',
  },
  // DocumentRegistry: who recorded a file hash
  documents: {
    '0x0ff96d06': 'recordsOf(bytes32)',
  },
  // StudentCardRegistry: the KTM a shared card names
  cards: {
    '0xbfcfd9b9': 'card(uint256)',
    '0x3e4f49e6': 'state(uint256)',
  },
  // PaymentLedger: a kwitansi, keyed by the salted receipt hash only the holder of the kwitansi can recompute
  payments: {
    '0x71958558': 'entry(bytes32,bytes32)',
    '0xe4683a79': 'refund(bytes32,bytes32)',
  },
  // EducationFund: a fund kwitansi, keyed by the salted NIM hash in the kwitansi
  fund: {
    '0xed5875e8': 'disbursement(bytes32,uint32,bytes32)',
    '0x6a29a620': 'funds(bytes32)',
  },
}

/** Contracts whose storage @elise/stateproof proves with eth_getProof, at any slot. */
export const PROOF_CONTRACTS = ['sbt', 'cards', 'anchor', 'documents']
/** Contracts proven only at the slots of a key read just before (see `createProofAllowance`). */
export const KEYED_PROOF_CONTRACTS = ['payments', 'fund']

/** Methods with no further restriction (no address or calldata in them). */
const PLAIN = new Set(['eth_chainId', 'net_version', 'eth_blockNumber'])
const MAX_PROOF_SLOTS = 32
const CALL_FIELDS = new Set(['to', 'data', 'input', 'from', 'gas'])

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HEX = /^0x(?:[0-9a-fA-F]{2})*$/
const QUANTITY = /^0x[0-9a-fA-F]{1,16}$/
const HASH = /^0x[0-9a-fA-F]{64}$/
const TAGS = new Set(['latest', 'safe', 'finalized', 'earliest', 'pending'])

/** A block parameter: a tag, a number, or an EIP-1898 {blockHash}/{blockNumber} object. */
function isBlockParam(b) {
  if (b === undefined) return true
  if (typeof b === 'string') return TAGS.has(b) || QUANTITY.test(b)
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false
  const keys = Object.keys(b)
  if (keys.every(k => k === 'blockHash' || k === 'requireCanonical')) return HASH.test(String(b.blockHash))
  return keys.length === 1 && QUANTITY.test(String(b.blockNumber))
}

/** Role name → lowercase address, from the consortium deployment JSON (keys anchor, sbt, documents, cards, …). */
export function contractsOf(deployment) {
  const out = new Map()
  if (!deployment || typeof deployment !== 'object') return out
  for (const role of Object.keys(CALLS)) {
    const a = deployment[role]
    if (typeof a === 'string' && ADDRESS.test(a)) out.set(a.toLowerCase(), role)
  }
  return out
}

const deny = (code, message) => ({ code, message })

/**
 * The PaymentLedger / EducationFund slots a client may prove: those of the keys its own eth_calls just named. `note`
 * records an allowed eth_call (entry/refund → that payment's entry and refund; disbursement → that disbursement;
 * funds → that fund's name hash); `covers` says whether every requested slot was noted for `client` in the last
 * `ttlMs`. In memory, per client (IP), bounded.
 */
export function createProofAllowance({ ttlMs = 10 * 60_000, max = 50_000, now = () => Date.now() } = {}) {
  const slots = new Map() // `${client}|${role}|${slot}` → expiry
  const keyOf = (client, role, slot) => `${client}|${role}|${BigInt(slot).toString(16)}`
  return {
    note(client, call, deployment) {
      const [tx] = call.params
      const role = contractsOf(deployment).get(String(tx.to).toLowerCase())
      if (!KEYED_PROOF_CONTRACTS.includes(role)) return
      const data = String(tx.data ?? tx.input)
      const sel = data.slice(0, 10).toLowerCase()
      const word = i => `0x${data.slice(10 + 64 * i, 10 + 64 * (i + 1))}`
      let derived = []
      try {
        if (role === 'payments' && (sel === '0x71958558' || sel === '0xe4683a79')) derived = ledgerSlots(word(0), word(1))
        else if (role === 'fund' && sel === '0xed5875e8') derived = disbursementSlots(word(0), Number(BigInt(word(1))), word(2))
        else if (role === 'fund' && sel === '0x6a29a620') derived = [fundNameSlot(word(0))]
      } catch {
        return
      }
      const until = now() + ttlMs
      for (const s of derived) {
        if (slots.size >= max) slots.delete(slots.keys().next().value)
        slots.set(keyOf(client, role, s), until)
      }
    },
    covers(client, role, requested) {
      const t = now()
      return requested.every(s => (slots.get(keyOf(client, role, s)) ?? 0) > t)
    },
  }
}

/**
 * Why one JSON-RPC call is refused, or null when it may go upstream. `deployment` is the consortium deployment JSON
 * (null while it is not written yet: then nothing that names a contract passes).
 */
export function refusal(call, deployment, opts = {}) {
  if (!call || typeof call !== 'object' || typeof call.method !== 'string') return deny(-32600, 'invalid request')
  const { method } = call
  const params = call.params === undefined ? [] : call.params
  if (!Array.isArray(params)) return deny(-32602, 'params must be an array')
  if (PLAIN.has(method)) return null

  if (method === 'eth_getBlockByNumber' || method === 'eth_getBlockByHash') {
    const [block, full] = params
    const okBlock = method === 'eth_getBlockByHash' ? HASH.test(String(block)) : typeof block === 'string' && isBlockParam(block)
    if (!okBlock || params.length > 2) return deny(-32602, `${method}: bad parameters`)
    if (full !== undefined && full !== false) return deny(-32602, `${method}: only block headers (hydrated = false) are served`)
    return null
  }

  const contracts = contractsOf(deployment)
  if (method === 'eth_call') {
    const [tx, block] = params
    if (params.length > 2) return deny(-32602, 'eth_call: state and block overrides are not accepted')
    if (!tx || typeof tx !== 'object' || Array.isArray(tx) || !isBlockParam(block)) return deny(-32602, 'eth_call: bad parameters')
    if (Object.keys(tx).some(k => !CALL_FIELDS.has(k))) return deny(-32602, 'eth_call: only to, data, from and gas are accepted')
    const role = typeof tx.to === 'string' && ADDRESS.test(tx.to) ? contracts.get(tx.to.toLowerCase()) : undefined
    if (!role) return deny(-32601, 'eth_call: contract not served by the public RPC')
    const data = tx.data ?? tx.input
    if (tx.data !== undefined && tx.input !== undefined && tx.data !== tx.input) return deny(-32602, 'eth_call: data and input differ')
    if (typeof data !== 'string' || !HEX.test(data) || data.length < 10) return deny(-32602, 'eth_call: bad calldata')
    if (!Object.hasOwn(CALLS[role], data.slice(0, 10).toLowerCase())) return deny(-32601, `eth_call: function not served on ${role}`)
    return null
  }

  if (method === 'eth_getProof') {
    const [address, slots, block] = params
    if (params.length !== 3 || !isBlockParam(block) || block === undefined) return deny(-32602, 'eth_getProof: bad parameters')
    const role = typeof address === 'string' && ADDRESS.test(address) ? contracts.get(address.toLowerCase()) : undefined
    const keyed = KEYED_PROOF_CONTRACTS.includes(role)
    if (!role || !(PROOF_CONTRACTS.includes(role) || keyed)) return deny(-32601, 'eth_getProof: contract not served by the public RPC')
    if (
      !Array.isArray(slots) ||
      slots.length > MAX_PROOF_SLOTS ||
      !slots.every(s => typeof s === 'string' && HEX.test(s) && s.length > 2 && s.length <= 66)
    )
      return deny(-32602, 'eth_getProof: bad storage keys')
    if (keyed && !opts.allowance?.covers(opts.client ?? '', role, slots))
      return deny(-32601, `eth_getProof: ${role} only at the slots of a record read just before`)
    return null
  }

  return deny(-32601, `method not allowed on the public read-only RPC: ${method}`)
}

/** True when `call` (one JSON-RPC request object) may be forwarded to the consortium. */
export const isAllowed = (call, deployment, opts) => refusal(call, deployment, opts) === null
