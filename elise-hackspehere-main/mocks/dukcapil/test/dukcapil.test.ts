import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, DEMO_RESIDENTS, parseClients } from '../src/index.ts'

const KEY = 'kunci-relayer-identitas-0001'
const { app } = createApp({ clients: { 'identity-relayer': KEY } })
const siti = DEMO_RESIDENTS[1]!
const ask = async (body: unknown, key: string | null = KEY) => {
  const res = await app.request('/verifikasi', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

test('all three fields of one resident → match; the answer carries nothing else', async () => {
  const r = await ask({ nik: siti.nik, name: 'siti  rahmawati', birthDate: siti.birthDate })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { match: true })
})

test('a wrong name, birth date or unknown NIK is the same plain no-match', async () => {
  for (const body of [
    { nik: siti.nik, name: 'Siti Rahma', birthDate: siti.birthDate },
    { nik: siti.nik, name: siti.name, birthDate: '2005-03-15' },
    { nik: '9909999999999999', name: siti.name, birthDate: siti.birthDate },
  ]) {
    const r = await ask(body)
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { match: false }, JSON.stringify(body))
  }
})

test('client key required; malformed input 400', async () => {
  assert.equal((await ask({ nik: siti.nik, name: siti.name, birthDate: siti.birthDate }, null)).status, 401)
  assert.equal((await ask({ nik: siti.nik, name: siti.name, birthDate: siti.birthDate }, 'kunci-lain-yang-salah-000')).status, 401)
  assert.equal((await ask({ nik: '123', name: siti.name, birthDate: siti.birthDate })).status, 400)
  assert.equal((await ask({ nik: siti.nik, name: siti.name, birthDate: '14-03-2005' })).status, 400)
  assert.equal((await app.request('/health')).status, 200)
})

test('never runs open: no client (or a short key) refuses to start', () => {
  assert.throws(() => createApp({ clients: {} }), /DUKCAPIL_CLIENTS/)
  assert.throws(() => createApp({ clients: { x: 'pendek' } }), /DUKCAPIL_CLIENTS/)
  assert.deepEqual(parseClients('identity-relayer=abc, x = y'), { 'identity-relayer': 'abc', x: 'y' })
})
