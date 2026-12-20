import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NIK_ATTRIBUTE, NIK_VALIDITY_SEC } from '@elise/hashing'
import { type Hex, hashTypedData, recoverAddress, type TypedDataDefinition, verifyTypedData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { parseConfig } from '../lib/config.ts'
import {
  asSignature,
  fundAcknowledgement,
  nikBinding,
  nikRevocation,
  objectionFiling,
  privyTypedData,
  refundConfirmation,
  type StudentTypedData,
} from '../lib/signing.ts'
import { privyOriginAllowed, walletKind } from '../lib/wallet.ts'

const S = 'x'.repeat(32)
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex
const contract = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Hex
const student = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d')

test('wallet switch: Privy only with an App ID; demo mode may still pick the demo wallet', () => {
  assert.equal(walletKind({ privyAppId: null, demo: true, choice: null }), 'demo')
  assert.equal(walletKind({ privyAppId: null, demo: false, choice: 'privy' }), 'demo')
  assert.equal(walletKind({ privyAppId: 'abc12345', demo: false, choice: null }), 'privy')
  assert.equal(walletKind({ privyAppId: 'abc12345', demo: true, choice: null }), 'privy')
  assert.equal(walletKind({ privyAppId: 'abc12345', demo: true, choice: 'demo' }), 'demo')
  // outside demo mode a stored choice can't bring the demo wallet back
  assert.equal(walletKind({ privyAppId: 'abc12345', demo: false, choice: 'demo' }), 'privy')
})

test('Privy allowed domains: exact origins, wildcards, and an unrestricted app', () => {
  const allowed = ['https://payus-plum.vercel.app', 'http://localhost:4720/', 'https://*.elise.example.id']
  assert.equal(privyOriginAllowed(allowed, 'http://127.0.0.1:4720'), false)
  assert.equal(privyOriginAllowed(allowed, 'http://localhost:4720'), true)
  assert.equal(privyOriginAllowed(allowed, 'HTTPS://payus-plum.vercel.app'), true)
  assert.equal(privyOriginAllowed(allowed, 'https://portal.elise.example.id'), true)
  assert.equal(privyOriginAllowed(allowed, 'https://a.b.elise.example.id'), false)
  assert.equal(privyOriginAllowed(allowed, 'https://elise.example.id.evil.test'), false)
  assert.equal(privyOriginAllowed([], 'http://127.0.0.1:4720'), true)
  assert.equal(privyOriginAllowed(undefined, 'http://127.0.0.1:4720'), true)
})

test('config: PRIVY_APP_ID is optional, trimmed, and checked', () => {
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S }).privyAppId, null)
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, PRIVY_APP_ID: '  ' }).privyAppId, null)
  assert.equal(parseConfig({ ELISE_SESSION_SECRET: S, PRIVY_APP_ID: ' clabc123def456 ' }).privyAppId, 'clabc123def456')
  assert.throws(() => parseConfig({ ELISE_SESSION_SECRET: S, PRIVY_APP_ID: 'x"><script>' }), /PRIVY_APP_ID/)
})

const cases: [string, StudentTypedData][] = [
  [
    'refund confirmation',
    refundConfirmation({ chainId: 910001, contract, message: { programId: h(1), receipt: h(2), refundReceipt: h(3) } }, h(4)),
  ],
  [
    'fund acknowledgement',
    fundAcknowledgement({ chainId: 910001, contract, message: { fundId: h(5), semesterId: 20251, nimHash: h(6) } }, h(7)),
  ],
  [
    'objection filing',
    objectionFiling(
      { chainId: 910001, registry: contract },
      { student: student.address, programId: h(8), semesterId: 20242, kind: 1, subject: h(9), evidenceHash: h(10), nonce: '3' },
    ),
  ],
  [
    'NIK binding',
    nikBinding(
      { chainId: 910001, registry: contract },
      { identity: student.address, name: NIK_ATTRIBUTE, value: h(11), validity: NIK_VALIDITY_SEC, nonce: '0' },
    ),
  ],
  [
    'NIK revocation',
    nikRevocation({ chainId: 910001, registry: contract }, { identity: student.address, name: NIK_ATTRIBUTE, value: h(11), nonce: '1' }),
  ],
]

for (const [name, def] of cases) {
  test(`typed-data parity: ${name} — the Privy payload signs the same digest as the demo wallet`, async () => {
    const json = privyTypedData(def)
    // what crosses to Privy is plain JSON (no bigint), with the domain spelled out
    assert.deepEqual(JSON.parse(JSON.stringify(json)), json)
    assert.deepEqual(json.domain, { ...def.domain, verifyingContract: def.domain.verifyingContract.toLowerCase() })
    assert.equal(json.primaryType, def.primaryType)
    assert.ok(json.types.EIP712Domain && json.types[def.primaryType])
    assert.deepEqual(json.types[def.primaryType], def.types[def.primaryType as keyof typeof def.types])
    // an eth_signTypedData_v4 signer hashes the JSON; the demo wallet hashes the viem definition
    const digest = hashTypedData(def as TypedDataDefinition)
    assert.equal(hashTypedData(json as unknown as TypedDataDefinition), digest)
    const privySig = await student.sign({ hash: hashTypedData(json as unknown as TypedDataDefinition) })
    const demoSig = await student.signTypedData(def as TypedDataDefinition)
    assert.equal(privySig, demoSig)
    assert.equal(await recoverAddress({ hash: digest, signature: privySig }), student.address)
    assert.ok(await verifyTypedData({ ...(def as TypedDataDefinition), address: student.address, signature: privySig }))
  })
}

test('typed-data: integers keep their exact value as decimal strings', () => {
  const def = nikBinding(
    { chainId: 1, registry: contract },
    { identity: student.address, name: NIK_ATTRIBUTE, value: h(1), validity: 2n ** 200n, nonce: 2n ** 64n + 1n },
  )
  const json = privyTypedData(def)
  assert.equal(json.message.validity, (2n ** 200n).toString())
  assert.equal(json.message.nonce, (2n ** 64n + 1n).toString())
})

test('signatures from a wallet are checked before they are used', () => {
  assert.equal(asSignature(`0x${'ab'.repeat(65)}`), `0x${'ab'.repeat(65)}`)
  assert.throws(() => asSignature('0x1234'), /invalid signature/)
  assert.throws(() => asSignature(undefined), /invalid signature/)
})
