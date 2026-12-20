// The "Remediation plan" export of a security scan: rows per finding (most severe first) with status, owner, deadline
// and steps, in English and Indonesian, as CSV and PDF.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createT, type Locale } from '../lib/i18n/core.ts'
import { makeFormat } from '../lib/i18n/format.ts'
import { type Messages, messages } from '../lib/i18n/messages/index.ts'
import { reportPdf } from '../lib/reports/pdf.ts'
import { remediationPlanReport } from '../lib/reports/remediation-plan.ts'
import { reportCsv } from '../lib/reports/report.ts'
import type { ScanFinding, ScanRemediation } from '../lib/services.ts'

const i18n = (locale: Locale) => ({ t: createT<Messages>(messages[locale], locale), f: makeFormat(locale) })
const AT = new Date('2026-11-21T03:04:00Z')

const finding = (id: string, severity: ScanFinding['severity'], name: string): ScanFinding => ({
  id: `node-${id}`,
  finding_id: id,
  vulnclass: 'sqli',
  name,
  severity,
  status: 'confirmed',
  summary: '',
  evidence: '',
})
const state = (findingId: string, over: Partial<ScanRemediation> = {}): ScanRemediation => ({
  scanId: '42',
  findingId,
  severity: 'high',
  status: 'open',
  owner: '',
  deadline: '2026-11-08',
  deadlineSetBy: 'severity',
  overdue: false,
  notes: '',
  firstSeen: '2026-11-01T02:00:00.000Z',
  updatedAt: '2026-11-01T02:00:00.000Z',
  lastRetest: null,
  draftLocales: [],
  draft: null,
  history: [],
  ...over,
})
const draft = (source: 'ai' | 'template') =>
  ({
    title: 'Fix SQL injection',
    risk: 'r',
    steps: [
      { order: 1, action: 'Use parameterised queries', detail: 'Bind every input.', example: null },
      { order: 2, action: 'Limit the database account', detail: 'No root.', example: null },
    ],
    verify: 'v',
    retest: 'rt',
    references: [],
    severity: 'high',
    priority: 'High',
    deadlineDays: 7,
    family: 'sqli',
    source,
    label: '',
    locale: 'en',
    note: null,
    fingerprint: 'f',
    cached: false,
  }) as ScanRemediation['draft']

const input = {
  scanId: '42',
  scanName: 'SIAKAD Kampus A',
  findings: [finding('F-2', 'low', 'Missing HSTS header'), finding('F-1', 'critical', 'SQL injection in login')],
  remediation: [
    state('F-1', { status: 'in_progress', owner: 'Vendor SIAKAD', overdue: true, deadline: '2026-11-04', draft: draft('ai') }),
    state('F-2', { status: 'verified_fixed' }),
  ],
  generatedAt: AT,
}

test('remediation plan: most severe first, status, owner, deadline, steps; AI drafts are flagged', () => {
  const r = remediationPlanReport(input, i18n('en'))
  assert.equal(r.slug, 'remediation-plan')
  assert.deepEqual(
    r.rows.map(x => [x.severity, x.finding, x.status, x.owner, x.deadline, x.overdue, x.source]),
    [
      ['Critical', 'SQL injection in login', 'Being fixed', 'Vendor SIAKAD', '2026-11-04', 'Yes', 'AI draft (review before use)'],
      ['Low', 'Missing HSTS header', 'Fixed, confirmed by retest', '', '2026-11-08', 'No', 'No steps yet'],
    ],
  )
  assert.equal(r.rows[0]?.steps, '1. Use parameterised queries: Bind every input.\n2. Limit the database account: No root.')
  assert.deepEqual(r.summary?.slice(1), [
    ['Fixed', '1'],
    ['Overdue', '1'],
    ['Awaiting retest', '0'],
  ])
  assert.match(r.notes?.[0] ?? '', /written by AI/)
  assert.equal(r.notes?.[1], 'Steps for SQL injection in login')

  const csv = reportCsv(r)
  assert.match(csv, /^﻿Severity,Finding,Status,Who fixes it,Deadline,Overdue,Steps from,Steps\r\n/)
  assert.match(csv, /"1\. Use parameterised queries: Bind every input\.\n2\. Limit/)
  const pdf = Buffer.from(reportPdf(r, i18n('en'))).toString('latin1')
  assert.match(pdf, /^%PDF-/)
  assert.match(pdf, /Remediation plan/)
})

test('remediation plan: Indonesian labels for the Indonesian viewer', () => {
  const r = remediationPlanReport(input, i18n('id'))
  assert.equal(r.slug, 'rencana-perbaikan')
  assert.equal(r.title, 'Rencana perbaikan')
  assert.deepEqual([r.rows[0]?.severity, r.rows[0]?.status, r.rows[0]?.overdue], ['Kritis', 'Sedang diperbaiki', 'Ya'])
  assert.match(reportCsv(r), /^﻿Tingkat keparahan,Temuan,Status,Penanggung jawab,Tenggat/)
})
