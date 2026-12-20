// Remediation per finding: the store (deadlines, allowed moves, retest verdicts, history) and the HTTP routes, with the
// engine stubbed and the real ai-assistant (fake model) answering draft requests in-process.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp as aiApp } from '@elise/ai-assistant'
import { fakeAiProvider } from '@elise/ai-assistant/fake'
import { SCANNER_AUDIENCE, signServiceToken, type TokenSubject } from '@elise/service-auth'
import type { Finding, Retest } from '../src/engine.ts'
import { createApp, draftRequest } from '../src/index.ts'
import { canMove, deadlineFor, openRemediationStore, REMEDIATION_STATUSES, RemediationError } from '../src/remediation.ts'

const T0 = new Date('2026-11-01T03:00:00Z') // 10:00 WIB
let clock = T0
const now = () => clock

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'node-7',
  finding_id: 'F-7',
  vulnclass: 'sqli',
  name: 'SQL injection on the semester parameter',
  severity: 'high',
  status: 'confirmed',
  summary: 'The semester parameter of /api/krs/{id} is joined into an SQL query.',
  evidence: "GET /api/krs/1042?semester=20251' HTTP/1.1\nHost: siakad.contoh.ac.id\n\nHTTP/1.1 500\nYou have an error in your SQL syntax",
  ts: '2026-11-01T02:00:00Z',
  ...over,
})
const retest = (id: number, verdict: Retest['verdict'], status: Retest['status'] = 'completed'): Retest => ({
  id,
  finding_id: 7,
  status,
  verdict,
  notes: '',
  summary: `retest ${id} ${verdict}`,
  evidence: '',
  error: '',
  created_at: '2026-11-02T00:00:00Z',
  finished_at: '2026-11-02T00:05:00Z',
})

test('deadline: from the severity, counted from the day the finding was first seen (WIB)', () => {
  const seen = new Date('2026-11-01T02:00:00Z')
  assert.deepEqual(
    (['critical', 'high', 'medium', 'low'] as const).map(s => deadlineFor(s, seen)),
    ['2026-11-04', '2026-11-08', '2026-12-01', '2027-01-30'],
  )
  // 20:00 UTC is already the next day in Jakarta
  assert.equal(deadlineFor('critical', new Date('2026-11-01T20:00:00Z')), '2026-11-05')

  clock = T0
  const s = openRemediationStore(':memory:', now)
  const st = s.list('scan-1', [finding({ severity: 'critical' })])[0]
  assert.ok(st)
  assert.equal(st.status, 'open')
  assert.equal(st.findingId, 'F-7')
  assert.equal(st.deadline, '2026-11-04')
  assert.equal(st.deadlineSetBy, 'severity')
  assert.equal(st.firstSeen, '2026-11-01T02:00:00.000Z')
  assert.deepEqual(
    st.history.map(h => [h.actor, h.action, h.to]),
    [['engine', 'created', 'open']],
  )
  // the engine raises the severity: a computed deadline follows, an officer's deadline stays
  assert.equal(s.list('scan-1', [finding({ severity: 'low' })])[0]?.deadline, '2027-01-30')
  s.patch('scan-1', 'F-7', { deadline: '2026-12-24' }, 'lldikti')
  assert.equal(s.list('scan-1', [finding({ severity: 'medium' })])[0]?.deadline, '2026-12-24')
  const back = s.patch('scan-1', 'F-7', { deadline: null }, 'lldikti')
  assert.deepEqual([back.deadline, back.deadlineSetBy], ['2026-12-01', 'severity'])
  s.close()
})

test('overdue: past the deadline and not verified fixed', () => {
  clock = T0
  const s = openRemediationStore(':memory:', now)
  s.list('scan-1', [finding({ severity: 'critical' })])
  clock = new Date('2026-11-04T16:00:00Z') // 23:00 WIB on the deadline day
  assert.equal(s.get('scan-1', 'F-7')?.overdue, false)
  clock = new Date('2026-11-04T17:30:00Z') // 00:30 WIB the next day
  assert.equal(s.get('scan-1', 'F-7')?.overdue, true)
  s.patch('scan-1', 'F-7', { status: 'in_progress' }, 'lldikti')
  s.patch('scan-1', 'F-7', { status: 'ready_for_retest' }, 'lldikti')
  s.applyRetests('scan-1', 'F-7', [retest(1, 'fixed')])
  assert.equal(s.get('scan-1', 'F-7')?.overdue, false, 'a verified fix is never overdue')
  s.close()
})

test('transitions: people move open → in_progress → ready_for_retest; only a retest sets fixed or still vulnerable', () => {
  assert.ok(canMove('open', 'in_progress'))
  assert.ok(canMove('in_progress', 'ready_for_retest'))
  assert.ok(canMove('still_vulnerable', 'in_progress'))
  for (const from of REMEDIATION_STATUSES) {
    assert.ok(!canMove(from, 'verified_fixed'), from)
    assert.ok(!canMove(from, 'still_vulnerable'), from)
  }
  clock = T0
  const s = openRemediationStore(':memory:', now)
  s.list('scan-1', [finding()])
  const refused = (p: Parameters<typeof s.patch>[2], code: string, status = 409) =>
    assert.throws(
      () => s.patch('scan-1', 'F-7', p, 'lldikti'),
      (e: unknown) => e instanceof RemediationError && e.code === code && e.status === status,
    )
  refused({ status: 'ready_for_retest' }, 'invalid_transition')
  refused({ status: 'verified_fixed' }, 'invalid_transition')
  refused({ status: 'done' }, 'bad_status', 400)
  refused({ owner: 'x'.repeat(121) }, 'bad_owner', 400)
  refused({ deadline: '2026-02-30' }, 'bad_deadline', 400)
  refused({ notes: 1 }, 'bad_notes', 400)
  refused({}, 'empty', 400)
  assert.throws(
    () => s.patch('scan-1', 'F-404', { owner: 'x' }, 'lldikti'),
    (e: unknown) => e instanceof RemediationError && e.status === 404,
  )

  clock = new Date('2026-11-02T03:00:00Z')
  const st = s.patch(
    'scan-1',
    'F-7',
    { status: 'in_progress', owner: '  Campus IT  (Pak Budi) ', notes: 'Vendor patch requested' },
    'lldikti',
  )
  assert.deepEqual([st.status, st.owner, st.notes], ['in_progress', 'Campus IT (Pak Budi)', 'Vendor patch requested'])
  assert.deepEqual(
    st.history.slice(1).map(h => [h.actor, h.action, h.from ?? null, h.to ?? null]),
    [
      ['lldikti', 'status', 'open', 'in_progress'],
      ['lldikti', 'owner', null, 'Campus IT (Pak Budi)'],
      ['lldikti', 'notes', null, null],
    ],
  )
  assert.equal(st.history[1]?.at, '2026-11-02T03:00:00.000Z')
  // the same status again is not a move and leaves no history
  assert.equal(s.patch('scan-1', 'F-7', { status: 'in_progress' }, 'pddikti').history.length, st.history.length)
  s.close()
})

test('retest verdicts: fixed → verified_fixed, reproduced → still_vulnerable, inconclusive → ready_for_retest with a note; once each', () => {
  clock = T0
  const s = openRemediationStore(':memory:', now)
  s.list('scan-1', [finding()])
  s.patch('scan-1', 'F-7', { status: 'in_progress' }, 'lldikti')
  s.retestStarted('scan-1', 'F-7', 'lldikti', 1)
  assert.equal(s.get('scan-1', 'F-7')?.status, 'ready_for_retest')

  // a running retest changes nothing
  assert.equal(s.applyRetests('scan-1', 'F-7', [retest(1, '', 'running')]), 0)
  assert.equal(s.applyRetests('scan-1', 'F-7', [retest(1, 'reproduced')]), 1)
  let st = s.get('scan-1', 'F-7')
  assert.equal(st?.status, 'still_vulnerable')
  assert.deepEqual(st?.lastRetest && [st.lastRetest.id, st.lastRetest.verdict], [1, 'reproduced'])
  // the same list again applies nothing
  assert.equal(s.applyRetests('scan-1', 'F-7', [retest(1, 'reproduced')]), 0)

  s.retestStarted('scan-1', 'F-7', 'lldikti', 2)
  assert.equal(s.applyRetests('scan-1', 'F-7', [retest(1, 'reproduced'), retest(2, 'inconclusive')]), 1)
  st = s.get('scan-1', 'F-7')
  assert.equal(st?.status, 'ready_for_retest')
  const last = st?.history.at(-1)
  assert.deepEqual([last?.actor, last?.action, last?.from, last?.to], ['engine', 'retest_verdict', 'ready_for_retest', 'ready_for_retest'])
  assert.match(last?.note ?? '', /retest #2: inconclusive/)

  assert.equal(s.applyRetests('scan-1', 'F-7', [retest(3, 'fixed'), retest(2, 'inconclusive')]), 1)
  st = s.get('scan-1', 'F-7')
  assert.equal(st?.status, 'verified_fixed')
  // people can reopen a verified fix, never set one
  assert.equal(s.patch('scan-1', 'F-7', { status: 'in_progress' }, 'lldikti').status, 'in_progress')
  s.close()
})

test('draft request: engine fields mapped to the ai-assistant contract, severity and class made safe', () => {
  const r = draftRequest({ ...finding({ severity: 'info' as never, vulnclass: 'sqli<script>', summary: '' }), report: '# r' }, 'id', true)
  assert.equal(r.finding.severity, 'low')
  assert.equal(r.finding.vulnclass, 'sqli script')
  assert.equal(r.finding.summary, 'SQL injection on the semester parameter')
  assert.deepEqual([r.targetKind, r.locale, r.fresh, r.report], ['web', 'id', true, '# r'])
  assert.deepEqual(Object.keys(r.finding).sort(), ['evidence', 'name', 'severity', 'summary', 'vulnclass'])
})

// ---- HTTP ----

const SECRET = 's'.repeat(40)
const AI_SECRET = 'rahasia-layanan-ai-untuk-uji-pemindai-000001'
const tok = (s: TokenSubject) => signServiceToken(SECRET, { ...s, aud: SCANNER_AUDIENCE })
const GOV = tok({ sub: 'lldikti', role: 'pemerintah' })
const ADMIN = tok({ sub: 'admin.ksa', role: 'admin', program: 'KSA/S1-INFORMATIKA' })

function harness(opts: { ai?: boolean; retests?: Retest[] } = {}) {
  const ai = aiApp({ auth: { secret: AI_SECRET }, provider: fakeAiProvider(), dataDir: ':memory:' })
  const aiCalls: Record<string, unknown>[] = []
  const realFetch = globalThis.fetch
  let retests = opts.retests ?? []
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('http://ai.test/')) {
      aiCalls.push(JSON.parse(String(init?.body)))
      return ai.app.request(url.slice('http://ai.test'.length), init)
    }
    if (url.includes('/api/exploration/findings?task='))
      return Response.json([
        finding(),
        finding({ id: 'node-8', finding_id: 'F-8', severity: 'critical', vulnclass: 'xss', name: 'Reflected XSS' }),
      ])
    if (/\/api\/exploration\/findings\/F-\d+\/retests$/.test(url)) {
      if (init?.method === 'POST') return Response.json({ retest: retest(9, '', 'pending'), created: true }, { status: 201 })
      return Response.json({ retests: url.includes('F-7') ? retests : [] })
    }
    if (/\/api\/exploration\/findings\/F-7\?/.test(url)) return Response.json({ ...finding(), report: '## Fix\nUse prepared statements.' })
    return Response.json({ error: `unexpected ${url}` }, { status: 500 })
  }) as typeof fetch
  const { app, store } = createApp({
    engine: { url: 'http://mesin.test' },
    auth: { secret: SECRET },
    now,
    ai: opts.ai === false ? null : { url: 'http://ai.test', secret: AI_SECRET },
  })
  const call = (method: string, path: string, token?: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return {
    call,
    aiCalls,
    setRetests: (r: Retest[]) => {
      retests = r
    },
    close: () => {
      globalThis.fetch = realFetch
      store.close()
      ai.close()
    },
  }
}

test('http: government only; list, change, retest sync, and validated moves', async () => {
  clock = T0
  const h = harness()
  try {
    assert.equal((await h.call('GET', '/scan/42/remediation')).status, 401)
    assert.equal((await h.call('GET', '/scan/42/remediation', ADMIN)).status, 403)
    assert.equal((await h.call('PATCH', '/scan/42/temuan/F-7/remediation', ADMIN, { status: 'in_progress' })).status, 403)

    const list = (await (await h.call('GET', '/scan/42/remediation', GOV)).json()) as {
      findingId: string
      status: string
      deadline: string
    }[]
    assert.deepEqual(
      list.map(r => [r.findingId, r.status, r.deadline]),
      [
        ['F-7', 'open', '2026-11-08'],
        ['F-8', 'open', '2026-11-04'],
      ],
    )
    assert.equal((await h.call('GET', '/scan/42/remediation?locale=fr', GOV)).status, 400)
    assert.equal((await h.call('GET', '/scan/42/temuan/F-404/remediation', GOV)).status, 404)

    const bad = await h.call('PATCH', '/scan/42/temuan/F-7/remediation', GOV, { status: 'verified_fixed' })
    assert.equal(bad.status, 409)
    assert.equal(((await bad.json()) as { code: string }).code, 'invalid_transition')

    const ok = await h.call('PATCH', '/scan/42/temuan/F-7/remediation', GOV, { status: 'in_progress', owner: 'Vendor SIAKAD' })
    assert.equal(ok.status, 200)
    const st = (await ok.json()) as { status: string; owner: string; history: { actor: string }[] }
    assert.deepEqual([st.status, st.owner, st.history.at(-1)?.actor], ['in_progress', 'Vendor SIAKAD', 'lldikti'])

    // starting a retest moves the finding to "ready for retest"; the verdict arrives with the next read
    assert.equal((await h.call('POST', '/scan/42/temuan/F-7/retest', GOV, { notes: 'patched' })).status, 201)
    const waiting = (await (await h.call('GET', '/scan/42/temuan/F-7/remediation', GOV)).json()) as { status: string }
    assert.equal(waiting.status, 'ready_for_retest')
    h.setRetests([retest(9, 'fixed')])
    const after = (await (await h.call('GET', '/scan/42/remediation', GOV)).json()) as { findingId: string; status: string }[]
    assert.equal(after.find(r => r.findingId === 'F-7')?.status, 'verified_fixed')
  } finally {
    h.close()
  }
})

test('http: draft from ai-assistant in the asked language, cached per language, regenerate asks again', async () => {
  clock = T0
  const h = harness()
  try {
    await h.call('GET', '/scan/42/remediation', GOV)
    const en = await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, {})
    assert.equal(en.status, 200)
    const d = (await en.json()) as {
      draft: { source: string; label: string; locale: string; steps: unknown[] }
      state: { draftLocales: string[] }
    }
    assert.deepEqual([d.draft.source, d.draft.locale, d.draft.label], ['ai', 'en', 'AI draft — review before use'])
    assert.ok(d.draft.steps.length >= 3)
    assert.deepEqual(d.state.draftLocales, ['en'])
    assert.equal(h.aiCalls.length, 1)
    assert.equal(h.aiCalls[0]?.locale, 'en')
    assert.match(String((h.aiCalls[0]?.finding as { evidence?: string } | undefined)?.evidence), /GET \/api\/krs\/1042/)

    // cached: no new AI call; the state carries it
    const again = (await (await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, {})).json()) as { draft: { cached: boolean } }
    assert.equal(again.draft.cached, true)
    assert.equal(h.aiCalls.length, 1)
    const st = (await (await h.call('GET', '/scan/42/temuan/F-7/remediation?locale=en', GOV)).json()) as {
      draft: { locale: string } | null
    }
    assert.equal(st.draft?.locale, 'en')

    // Indonesian is its own draft
    const id = (await (await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, { locale: 'id' })).json()) as {
      draft: { label: string }
      state: { draftLocales: string[] }
    }
    assert.equal(id.draft.label, 'Draf AI — tinjau sebelum dipakai')
    assert.deepEqual(id.state.draftLocales, ['en', 'id'])

    // regenerate goes to the AI again and says so
    const re = (await (await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, { regenerate: true })).json()) as {
      state: { history: { action: string; note?: string; actor: string }[] }
    }
    assert.equal(h.aiCalls.length, 3)
    assert.equal(h.aiCalls[2]?.fresh, true)
    const last = re.state.history.at(-1)
    assert.deepEqual([last?.action, last?.note, last?.actor], ['draft', 'en (regenerate)', 'lldikti'])
    assert.equal((await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, { locale: 'fr' })).status, 400)
  } finally {
    h.close()
  }
})

test('http: without the AI service a draft is 503 and nothing else breaks', async () => {
  clock = T0
  const h = harness({ ai: false })
  try {
    assert.equal((await h.call('GET', '/scan/42/remediation', GOV)).status, 200)
    const res = await h.call('POST', '/scan/42/temuan/F-7/remediation/draft', GOV, {})
    assert.equal(res.status, 503)
  } finally {
    h.close()
  }
})
