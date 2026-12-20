// "Remediation plan" of one scan as CSV or PDF (?format=pdf), in the viewer's language. Government only; anyone else
// gets a 404 like the other exports.
import { currentUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n'
import { remediationPlanReport } from '@/lib/reports/remediation-plan'
import { reportResponse } from '@/lib/reports/respond'
import { scannerApi } from '@/lib/services'

export async function GET(req: Request, ctx: RouteContext<'/pemerintah/keamanan/[id]/ekspor'>) {
  const { id } = await ctx.params
  const [user, i18n] = await Promise.all([currentUser(), getI18n()])
  if (user?.role !== 'pemerintah') return new Response(i18n.t('documents.export.notFound'), { status: 404 })
  const api = scannerApi(user)
  const [task, findings, remediation] = await Promise.all([api.scan(id), api.findings(id), api.remediation(id, i18n.locale)])
  const format = new URL(req.url).searchParams.get('format')
  if (!findings.ok || !remediation.ok) {
    const error = !findings.ok ? findings.error : !remediation.ok ? remediation.error : ''
    const status = !findings.ok ? findings.status : !remediation.ok ? remediation.status : 502
    return reportResponse(
      { ok: false, status: status || 502, error: i18n.t('pemerintah.remediation.report.unavailable', { error }) },
      format,
      i18n,
    )
  }
  const report = remediationPlanReport(
    {
      scanId: id,
      scanName: task.ok ? task.data.name : undefined,
      findings: findings.data,
      remediation: remediation.data,
      generatedAt: new Date(),
    },
    i18n,
  )
  return reportResponse({ ok: true, report }, format, i18n)
}
