// The "Remediation plan" of one security scan: per finding its severity, title, remediation status, who fixes it, the
// deadline, and the fix steps, in the viewer's language. The CSV holds every step in one cell; the PDF lists them
// under the table. Pure, so it is tested without the services.
import type { RemediationStatus, ScanFinding, ScanRemediation } from '../services.ts'
import type { Report, ReportI18n } from './report.ts'

const SEV_RANK: Record<ScanFinding['severity'], number> = { critical: 0, high: 1, medium: 2, low: 3 }
const STATUSES: readonly RemediationStatus[] = ['open', 'in_progress', 'ready_for_retest', 'verified_fixed', 'still_vulnerable']

export function remediationPlanReport(
  input: { scanId: string; scanName?: string; findings: ScanFinding[]; remediation: ScanRemediation[]; generatedAt: Date },
  { t }: ReportI18n,
): Report {
  const byKey = new Map(input.remediation.map(r => [r.findingId, r]))
  const findings = input.findings.slice().sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9))
  const name = input.scanName || t('pemerintah.scan.untitled', { id: input.scanId })
  const stepLines = (r: ScanRemediation | undefined) =>
    (r?.draft?.steps ?? []).map(s => t('pemerintah.remediation.report.step', { order: s.order, action: s.action, detail: s.detail }))
  const rows = findings.map(f => {
    const r = byKey.get(String(f.finding_id ?? f.id))
    const sev = (['critical', 'high', 'medium', 'low'] as const).includes(f.severity)
      ? t(`pemerintah.scan.severity.${f.severity}`)
      : f.severity
    return {
      severity: sev,
      finding: f.name || f.vulnclass,
      status: r && STATUSES.includes(r.status) ? t(`pemerintah.remediation.status.${r.status}`) : '',
      owner: r?.owner ?? '',
      deadline: r?.deadline ?? '',
      overdue: r ? t(r.overdue ? 'documents.report.yes' : 'documents.report.no') : '',
      source: t(
        r?.draft
          ? r.draft.source === 'ai'
            ? 'pemerintah.remediation.report.source.ai'
            : 'pemerintah.remediation.report.source.template'
          : 'pemerintah.remediation.report.source.none',
      ),
      steps: stepLines(r).join('\n'),
    }
  })
  const counts = {
    fixed: input.remediation.filter(r => r.status === 'verified_fixed').length,
    overdue: input.remediation.filter(r => r.overdue).length,
    awaiting: input.remediation.filter(r => r.status === 'ready_for_retest').length,
  }
  const notes: string[] = []
  if (input.remediation.some(r => r.draft?.source === 'ai')) notes.push(t('pemerintah.remediation.report.aiNote'))
  for (const f of findings) {
    const lines = stepLines(byKey.get(String(f.finding_id ?? f.id)))
    if (lines.length) notes.push(t('pemerintah.remediation.report.stepsOf', { finding: f.name || f.vulnclass }), ...lines)
  }
  return {
    slug: t('pemerintah.remediation.report.slug'),
    title: t('pemerintah.remediation.report.title'),
    subtitle: t('pemerintah.remediation.report.subtitle', { name }),
    filters: [[t('pemerintah.remediation.report.filter.scan'), input.scanId]],
    source: t('pemerintah.remediation.report.source'),
    generatedAt: input.generatedAt,
    summary: [
      [t('pemerintah.scan.summary.findings'), String(findings.length)],
      [t('pemerintah.remediation.summary.fixed'), String(counts.fixed)],
      [t('pemerintah.remediation.summary.overdue'), String(counts.overdue)],
      [t('pemerintah.remediation.summary.awaiting'), String(counts.awaiting)],
    ],
    columns: [
      { key: 'severity', label: t('pemerintah.remediation.report.col.severity'), width: 0.8 },
      { key: 'finding', label: t('pemerintah.remediation.report.col.finding'), width: 2 },
      { key: 'status', label: t('pemerintah.remediation.report.col.status'), width: 1.2 },
      { key: 'owner', label: t('pemerintah.remediation.report.col.owner'), width: 1.2 },
      { key: 'deadline', label: t('pemerintah.remediation.report.col.deadline'), width: 0.9 },
      { key: 'overdue', label: t('pemerintah.remediation.report.col.overdue'), width: 0.7 },
      { key: 'source', label: t('pemerintah.remediation.report.col.source'), width: 1.1 },
      { key: 'steps', label: t('pemerintah.remediation.report.col.steps'), width: 2.5 },
    ],
    rows,
    notes,
    empty: t('pemerintah.remediation.report.empty'),
  }
}
