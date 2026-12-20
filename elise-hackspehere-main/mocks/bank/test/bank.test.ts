import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, parseClients } from '../src/index.ts'

const KEYS = { gateway: 'kunci-gateway', puslapdik: 'kunci-puslapdik' }
const setup = (extra: Partial<Parameters<typeof createApp>[0]> = {}) => createApp({ dbPath: ':memory:', clients: KEYS, ...extra })
const call = async (app: ReturnType<typeof setup>['app'], method: string, path: string, body?: unknown, key?: string) => {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

test('virtual-account payment: settled with a fresh 32-byte ref, visible in the feed', async () => {
  const { app } = setup()
  const p = await call(app, 'POST', '/va/payments', { program: 'P', nim: '1', semester: 20251, amount: 4_800_000, golongan: 3 })
  assert.equal(p.status, 201)
  assert.match(p.body.ref, /^0x[0-9a-f]{64}$/)
  assert.equal(p.body.payer, 'MAHASISWA')
  assert.equal(p.body.feeType, 'UKT')
  const q = await call(app, 'POST', '/va/payments', { program: 'P', nim: '1', semester: 20251, amount: 4_800_000 })
  assert.notEqual(q.body.ref, p.body.ref)
  assert.equal((await call(app, 'GET', '/events')).status, 401)
  const feed = await call(app, 'GET', '/events?after=1', undefined, KEYS.gateway)
  assert.deepEqual(
    feed.body.map((s: { id: number }) => s.id),
    [2],
  )
  assert.equal((await call(app, 'POST', '/va/payments', { program: 'P', nim: '1', semester: 20251, amount: 0 })).status, 400)
  assert.equal((await call(app, 'POST', '/va/payments', { program: 'P', nim: '1', semester: 20251, amount: 1, feeType: 'X' })).status, 400)
})

test('payout: UKT to the campus and allowance to the student, idempotent, only for Puslapdik', async () => {
  const { app } = setup()
  const order = {
    idempotencyKey: 'k1',
    program: 'P',
    nim: '7',
    semester: 20251,
    ukt: 2_400_000,
    allowance: 950_000,
    golongan: 1,
    memo: { fundId: '0x01' },
  }
  assert.equal((await call(app, 'POST', '/payouts', order, KEYS.gateway)).status, 403)
  const a = await call(app, 'POST', '/payouts', order, KEYS.puslapdik)
  assert.equal(a.status, 201)
  assert.equal(a.body.payment.payer, 'KIP')
  assert.equal(a.body.payment.amount, 2_400_000)
  assert.deepEqual(a.body.payment.memo, { fundId: '0x01' })
  assert.equal(a.body.transfer.amount, 950_000)
  const again = await call(app, 'POST', '/payouts', order, KEYS.puslapdik)
  assert.equal(again.body.payment.id, a.body.payment.id)
  const st = await call(app, 'GET', '/accounts/students/7/statement')
  assert.deepEqual(
    st.body.map((c: { credited: number }) => c.credited),
    [950_000],
  )
})

test('refund: once per payment, never more than paid; a skimmed credit arrives short', async () => {
  const { app } = setup({ allowTestHooks: true })
  const p = await call(app, 'POST', '/va/payments', { program: 'P', nim: '9', semester: 20251, amount: 1_000 })
  assert.equal((await call(app, 'POST', '/refunds', { settlementId: p.body.id, amount: 2_000 }, KEYS.gateway)).status, 400)
  await call(app, 'POST', '/__test/skim', { nim: '9', amount: 100 })
  const r = await call(app, 'POST', '/refunds', { settlementId: p.body.id }, KEYS.gateway)
  assert.equal(r.status, 201)
  assert.equal(r.body.kind, 'REFUND')
  assert.equal(r.body.refundOf, p.body.id)
  assert.equal(r.body.amount, 1_000)
  assert.equal((await call(app, 'POST', '/refunds', { settlementId: p.body.id }, KEYS.gateway)).status, 409)
  const st = await call(app, 'GET', '/accounts/students/9/statement')
  assert.deepEqual(
    st.body.map((c: { booked: number; credited: number }) => [c.booked, c.credited]),
    [[1_000, 900]],
  )
})

test('test hook absent unless enabled; BANK_CLIENTS parsing', async () => {
  const { app } = setup()
  assert.equal((await app.request('/__test/skim', { method: 'POST' })).status, 404)
  assert.deepEqual(parseClients('gateway=a; puslapdik=b,other=c'), { gateway: 'a', puslapdik: 'b' })
})
