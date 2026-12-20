import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { didFixture, fundAckFixture, merkleFixture, objectionFixture, refundFixture, sealFixture } from '../src/fixtures.ts'

const committed = (name: string) => JSON.parse(readFileSync(new URL(`../../../contracts/test/fixtures/${name}`, import.meta.url), 'utf8'))

// If one of these fails, the encoding changed: run `pnpm fixtures` and re-run `forge test`.
test('merkle.json matches the current leaf encoding', () => assert.deepEqual(committed('merkle.json'), merkleFixture()))
test('did.json matches what viem signs today', async () => assert.deepEqual(committed('did.json'), await didFixture()))
test('seal.json matches the current commit-reveal seal', () => assert.deepEqual(committed('seal.json'), sealFixture()))
test('fund-ack.json matches the current Acknowledge signature', async () =>
  assert.deepEqual(committed('fund-ack.json'), await fundAckFixture()))
test('refund.json matches the current ConfirmRefund signature', async () =>
  assert.deepEqual(committed('refund.json'), await refundFixture()))
test('objection.json matches the current FileObjection signature', async () =>
  assert.deepEqual(committed('objection.json'), await objectionFixture()))
