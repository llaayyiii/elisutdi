import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  academicAnchorAbi,
  diplomaSBTAbi,
  documentRegistryAbi,
  educationFundAbi,
  ethereumDIDRegistryAbi,
  objectionRegistryAbi,
  paymentLedgerAbi,
  studentCardRegistryAbi,
} from '@elise/chain'
import { encodeFunctionData, toFunctionSelector, toFunctionSignature } from 'viem'
import { disbursementSlots, ledgerSlots } from '../../../packages/stateproof/src/index.ts'
import { CALLS, createProofAllowance, isAllowed, KEYED_PROOF_CONTRACTS, PROOF_CONTRACTS, refusal } from '../public-rpc-policy.mjs'

// the shape of ~/elise-data/deployments/consortium.json
const dep = {
  anchor: '0x67d269191c92Caf3cD7723F116c85e6E9bf55933',
  cards: '0x0E801D84Fa97b50751Dbf25036d067dCf18858bF',
  council: '0xc5a5C42992dECbae36851359345FE25997F5C42d',
  did: '0x1613beB3B2C4f22Ee086B2b38C1476A3cE7f78E8',
  documents: '0x95401dc811bb5740090279Ba06cfA8fcF6113778',
  fees: '0x998abeb3E57409262aE5b751f60747921B33613E',
  fund: '0x4826533B4897376654Bb4d4AD88B7faFD0C98528',
  objections: '0x70e0bA845a1A0F2DA3359C97E0285013525FFC49',
  payments: '0x851356ae760d987E095750cCeb3bC6014560891C',
  sbt: '0xa82fF9aFd8f496c3d6ac40E2a0F282E47488CFc9',
  guardian: '0xBcd4042DE499D14e55001CcbB24a551F3b954096',
}
const ABI = {
  anchor: academicAnchorAbi,
  sbt: diplomaSBTAbi,
  documents: documentRegistryAbi,
  cards: studentCardRegistryAbi,
  payments: paymentLedgerAbi,
  fund: educationFundAbi,
}
const B32 = `0x${'ab'.repeat(32)}`
const WALLET = '0x5f480653994f40023760Ca09F1ECF19adDa49DB6'
const call = (to, data, block = 'latest') => ({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, block] })

test('every allowed selector is the function it names in the deployed ABI', () => {
  for (const [role, fns] of Object.entries(CALLS))
    for (const [selector, signature] of Object.entries(fns)) {
      const fn = ABI[role].find(x => x.type === 'function' && toFunctionSignature(x) === signature)
      assert.ok(fn, `${role}.${signature} is not in the ABI`)
      assert.equal(toFunctionSelector(fn), selector, `${role}.${signature}`)
    }
})

test('the reads the browser verifier makes pass (packages/credentials/src/reads.ts, @elise/stateproof)', () => {
  const reads = [
    [dep.anchor, encodeFunctionData({ abi: academicAnchorAbi, functionName: 'programIssuer', args: [B32] })],
    [dep.anchor, encodeFunctionData({ abi: academicAnchorAbi, functionName: 'history', args: [B32, 20251] })],
    [dep.anchor, encodeFunctionData({ abi: academicAnchorAbi, functionName: 'alignedRoot', args: [B32, 20251] })],
    [dep.anchor, encodeFunctionData({ abi: academicAnchorAbi, functionName: 'status', args: [B32, 20251] })],
    [
      dep.anchor,
      encodeFunctionData({
        abi: academicAnchorAbi,
        functionName: 'verifyRecord',
        args: [B32, 20251, { nimHash: B32, courseCode: 'IF2201', credits: 3, letterGrade: 'A', scoreX100: 8850, version: 1 }, [B32]],
      }),
    ],
    [dep.sbt, encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'credential', args: [1n] })],
    [dep.sbt, encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'ownerOf', args: [1n] })],
    [dep.documents, encodeFunctionData({ abi: documentRegistryAbi, functionName: 'recordsOf', args: [B32] })],
    [dep.cards, encodeFunctionData({ abi: studentCardRegistryAbi, functionName: 'card', args: [1n] })],
    [dep.cards, encodeFunctionData({ abi: studentCardRegistryAbi, functionName: 'state', args: [1n] })],
    [dep.payments, encodeFunctionData({ abi: paymentLedgerAbi, functionName: 'entry', args: [B32, B32] })],
    [dep.payments, encodeFunctionData({ abi: paymentLedgerAbi, functionName: 'refund', args: [B32, B32] })],
    [dep.fund, encodeFunctionData({ abi: educationFundAbi, functionName: 'disbursement', args: [B32, 20251, B32] })],
    [dep.fund, encodeFunctionData({ abi: educationFundAbi, functionName: 'funds', args: [B32] })],
  ]
  for (const [to, data] of reads) assert.equal(refusal(call(to, data), dep), null, data.slice(0, 10))
  // addresses in any case, block numbers, EIP-1898 block objects
  assert.ok(isAllowed(call(dep.sbt.toLowerCase(), reads[5][1], '0x10'), dep))
  assert.ok(isAllowed(call(dep.sbt.toUpperCase().replace('0X', '0x'), reads[5][1], { blockHash: B32 }), dep))

  for (const role of PROOF_CONTRACTS)
    assert.ok(isAllowed({ method: 'eth_getProof', params: [dep[role], [B32, `0x${'0'.repeat(63)}8`], '0x1f'] }, dep))
  assert.ok(isAllowed({ method: 'eth_getBlockByNumber', params: ['0x1f', false] }, dep))
  assert.ok(isAllowed({ method: 'eth_getBlockByHash', params: [B32, false] }, dep))
  for (const method of ['eth_chainId', 'net_version', 'eth_blockNumber']) assert.ok(isAllowed({ method, params: [] }, dep))
  assert.ok(isAllowed({ method: 'eth_chainId' }, dep))
})

test('wallet-keyed and private reads are refused: fund, payments, objections, DID beyond the verifier selectors', () => {
  const owners = encodeFunctionData({ abi: ethereumDIDRegistryAbi, functionName: 'identityOwner', args: [WALLET] })
  assert.match(refusal(call(dep.did, owners), dep).message, /contract not served/)
  const nonce = encodeFunctionData({ abi: objectionRegistryAbi, functionName: 'nonces', args: [WALLET] })
  assert.match(refusal(call(dep.objections, nonce), dep).message, /contract not served/)
  // a selector the verifier never calls, on a contract it does read
  const fundRole = encodeFunctionData({ abi: educationFundAbi, functionName: 'hasRole', args: [B32, WALLET] })
  assert.match(refusal(call(dep.fund, fundRole), dep).message, /function not served on fund/)
  const sbtBalance = encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'balanceOf', args: [WALLET] })
  assert.match(refusal(call(dep.sbt, sbtBalance), dep).message, /function not served on sbt/)
  // council, fees and unknown contracts
  assert.equal(isAllowed(call(dep.council, '0xda35c664'), dep), false)
  assert.equal(isAllowed(call(dep.fees, '0x12345678'), dep), false)
  assert.equal(isAllowed(call(WALLET, '0x70a08231'), dep), false)
  // non-contract roles in the deployment file are not contracts the proxy serves
  assert.equal(isAllowed(call(dep.guardian, '0x70a08231'), dep), false)
})

test('logs, raw storage, balances, calldata and writes are never served', () => {
  const methods = [
    ['eth_getLogs', [{ address: dep.fund, fromBlock: '0x0', toBlock: '0x10' }]],
    ['eth_getLogs', [{ blockHash: B32 }]],
    ['eth_getStorageAt', [dep.fund, '0x0', 'latest']],
    ['eth_getBalance', [WALLET, 'latest']],
    ['eth_getTransactionByHash', [B32]],
    ['eth_getTransactionReceipt', [B32]],
    ['eth_getCode', [dep.fund, 'latest']],
    ['eth_sendRawTransaction', ['0x00']],
    ['eth_estimateGas', [{ to: dep.fund, data: '0x' }]],
    ['debug_traceTransaction', [B32]],
  ]
  for (const [method, params] of methods) assert.equal(isAllowed({ method, params }, dep), false, method)
})

test('eth_call tricks: overrides, extra fields, mismatched data/input, short calldata', () => {
  const credential = encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'credential', args: [1n] })
  // a state override could put code at an allowed address that reads any other contract
  assert.match(refusal({ method: 'eth_call', params: [{ to: dep.sbt, data: credential }, 'latest', {}] }, dep).message, /overrides/)
  assert.equal(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, data: credential, code: '0x00' }, 'latest'] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, data: credential, input: '0x70a08231' }, 'latest'] }, dep), false)
  assert.ok(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, input: credential }, 'latest'] }, dep))
  assert.ok(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, data: credential, from: WALLET, gas: '0x5208' }, 'latest'] }, dep))
  assert.equal(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, data: '0xa9a1' }, 'latest'] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt }, 'latest'] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_call', params: [{ to: dep.sbt, data: credential }, 'nope'] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_call', params: { to: dep.sbt, data: credential } }, dep), false)
})

test('proofs for diploma, KTM, grade report and document records; never DID, objections or fees; block headers only', () => {
  assert.deepEqual(PROOF_CONTRACTS, ['sbt', 'cards', 'anchor', 'documents'])
  for (const role of ['objections', 'did', 'fees', 'council'])
    assert.equal(isAllowed({ method: 'eth_getProof', params: [dep[role] ?? WALLET, [B32], 'latest'] }, dep), false, role)
  // payments and fund need a key read just before (next test)
  for (const role of KEYED_PROOF_CONTRACTS)
    assert.match(refusal({ method: 'eth_getProof', params: [dep[role], [B32], 'latest'] }, dep).message, /read just before/)
  assert.equal(isAllowed({ method: 'eth_getProof', params: [dep.sbt, Array(33).fill(B32), 'latest'] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_getProof', params: [dep.sbt, [B32]] }, dep), false)
  assert.match(refusal({ method: 'eth_getBlockByNumber', params: ['latest', true] }, dep).message, /hydrated = false/)
  assert.equal(isAllowed({ method: 'eth_getBlockByHash', params: [B32, true] }, dep), false)
  assert.equal(isAllowed({ method: 'eth_getBlockByNumber', params: ['latest'] }, dep), true)
})

test('payments and fund: proofs only at the slots of the key the same client just read, for a while', () => {
  let t = 1_000
  const allowance = createProofAllowance({ ttlMs: 60_000, now: () => t })
  const programId = `0x${'11'.repeat(32)}`
  const receipt = `0x${'22'.repeat(32)}`
  const slots = ledgerSlots(programId, receipt)
  const proof = (role, s) => ({ method: 'eth_getProof', params: [dep[role], s, '0x10'] })
  const opts = { allowance, client: '203.0.113.7' }
  assert.equal(isAllowed(proof('payments', slots), dep, opts), false)

  const entry = call(dep.payments, encodeFunctionData({ abi: paymentLedgerAbi, functionName: 'entry', args: [programId, receipt] }))
  assert.equal(refusal(entry, dep), null)
  allowance.note(opts.client, entry, dep)
  assert.equal(isAllowed(proof('payments', slots), dep, opts), true)
  // another client, another key, another contract, or later: refused
  assert.equal(isAllowed(proof('payments', slots), dep, { allowance, client: '198.51.100.1' }), false)
  assert.equal(isAllowed(proof('payments', ledgerSlots(programId, B32)), dep, opts), false)
  assert.equal(isAllowed(proof('payments', [...slots, B32]), dep, opts), false)
  assert.equal(isAllowed(proof('fund', slots), dep, opts), false)
  t += 61_000
  assert.equal(isAllowed(proof('payments', slots), dep, opts), false)

  // a fund kwitansi: disbursement(fundId, semesterId, nimHash) opens that disbursement and the fund's name hash
  const fundId = `0x${'33'.repeat(32)}`
  const nimHash = `0x${'44'.repeat(32)}`
  const d = call(dep.fund, encodeFunctionData({ abi: educationFundAbi, functionName: 'disbursement', args: [fundId, 20251, nimHash] }))
  allowance.note(opts.client, d, dep)
  assert.equal(isAllowed(proof('fund', disbursementSlots(fundId, 20251, nimHash)), dep, opts), true)
  assert.equal(isAllowed(proof('fund', disbursementSlots(fundId, 20252, nimHash)), dep, opts), false)
  // reads of other contracts open nothing
  allowance.note(opts.client, call(dep.sbt, encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'credential', args: [1n] })), dep)
})

test('without a deployment file nothing that names a contract passes', () => {
  const credential = encodeFunctionData({ abi: diplomaSBTAbi, functionName: 'credential', args: [1n] })
  assert.equal(isAllowed(call(dep.sbt, credential), null), false)
  assert.equal(isAllowed({ method: 'eth_getProof', params: [dep.sbt, [B32], 'latest'] }, {}), false)
  assert.equal(isAllowed({ method: 'eth_chainId', params: [] }, null), true)
  assert.equal(isAllowed(null, dep), false)
  assert.equal(isAllowed({ params: [] }, dep), false)
})
