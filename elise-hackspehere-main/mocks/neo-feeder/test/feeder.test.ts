import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/index.ts'

const KSA = 'KSA/S1-INFORMATIKA'
const KSB = 'KSB/S1-SISTEM-INFORMASI'
const passwords = `PDDIKTI=p,${KSA}=a,${KSB}=b`
const rec = (nim: string) => ({
  nim,
  salt: `0x${'11'.repeat(32)}`,
  courseCode: 'IF2201',
  credits: 3,
  letterGrade: 'A',
  score: '88.00',
  version: 1,
})

function client(allowTamper = false) {
  const { app, close } = createApp({ dbPath: ':memory:', passwords, allowTamper })
  const ws = async (body: object) => (await app.request('/ws/live2.php', { method: 'POST', body: JSON.stringify(body) })).json()
  const token = async (username: string, password: string) => (await ws({ act: 'GetToken', username, password })).data?.token as string
  return { app, close, ws, token }
}

test('campus submits its own program; PDDikti lists and reads', async () => {
  const f = client()
  const a = await f.token(KSA, 'a')
  const ins = await f.ws({
    act: 'InsertNilaiPerkuliahanKelas',
    token: a,
    record: { program: KSA, semester: 20251, records: [rec('1'), rec('2'), { ...rec('1'), courseCode: '@KTM', credits: 0 }] },
  })
  assert.deepEqual(ins, { error_code: 0, error_desc: '', data: { id: 1 } })
  const p = await f.token('PDDIKTI', 'p')
  const list = await f.ws({ act: 'GetListKirimanNilai', token: p })
  assert.equal(list.data.length, 1)
  // the count is of grades: ELISE's reserved per-context records are in the data but not counted
  assert.deepEqual({ ...list.data[0], submitted_at: 0 }, { id: 1, program: KSA, semester: 20251, count: 2, submitted_at: 0 })
  const detail = await f.ws({ act: 'GetDetailNilaiPerkuliahanKelas', token: p, filter: { id: 1 } })
  assert.deepEqual(detail.data.records, [rec('1'), rec('2'), { ...rec('1'), courseCode: '@KTM', credits: 0 }])
  assert.equal((await f.ws({ act: 'GetDetailNilaiPerkuliahanKelas', token: p, filter: { id: 9 } })).error_code, 2)
  f.close()
})

test('refusals: wrong secret, other program, campus reading, bad token, bad record', async () => {
  const f = client()
  assert.equal((await f.ws({ act: 'GetToken', username: KSA, password: 'b' })).error_code, 103)
  const a = await f.token(KSA, 'a')
  assert.equal(
    (await f.ws({ act: 'InsertNilaiPerkuliahanKelas', token: a, record: { program: KSB, semester: 20251, records: [rec('1')] } }))
      .error_code,
    104,
  )
  assert.equal((await f.ws({ act: 'GetListKirimanNilai', token: a })).error_code, 104)
  assert.equal((await f.ws({ act: 'GetDetailNilaiPerkuliahanKelas', token: a, filter: { id: 1 } })).error_code, 104)
  assert.equal((await f.ws({ act: 'GetListKirimanNilai', token: 'x.y' })).error_code, 100)
  const bad = { ...rec('1'), salt: '0x12' }
  assert.equal(
    (await f.ws({ act: 'InsertNilaiPerkuliahanKelas', token: a, record: { program: KSA, semester: 20251, records: [bad] } })).error_code,
    1,
  )
  const p = await f.token('PDDIKTI', 'p')
  assert.equal(
    (await f.ws({ act: 'InsertNilaiPerkuliahanKelas', token: p, record: { program: 'PDDIKTI', semester: 1, records: [] } })).error_code,
    104,
  )
  f.close()
})

test('tamper hook: absent by default, alters GetDetail when armed', async () => {
  const off = client()
  assert.equal(
    (await off.app.request('/__test/tamper', { method: 'POST', body: JSON.stringify({ program: KSA, semester: 20251 }) })).status,
    404,
  )
  off.close()

  const f = client(true)
  const a = await f.token(KSA, 'a')
  await f.ws({ act: 'InsertNilaiPerkuliahanKelas', token: a, record: { program: KSA, semester: 20251, records: [rec('1')] } })
  const p = await f.token('PDDIKTI', 'p')
  const read = async () => (await f.ws({ act: 'GetDetailNilaiPerkuliahanKelas', token: p, filter: { id: 1 } })).data.records[0].score
  assert.equal(await read(), '88.00')
  await f.app.request('/__test/tamper', { method: 'POST', body: JSON.stringify({ program: KSA, semester: 20251, enabled: true }) })
  assert.equal(await read(), '95.00')
  await f.app.request('/__test/tamper', { method: 'POST', body: JSON.stringify({ program: KSA, semester: 20251, enabled: false }) })
  assert.equal(await read(), '88.00')
  f.close()
})
