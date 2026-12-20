// A report as a download in the viewer's language: CSV (UTF-8 with BOM) or PDF, never cached, named after the report and the day it was made.
import { reportPdf } from './pdf.ts'
import { type ReportI18n, reportCsv, reportFileName } from './report.ts'
import type { ReportResult } from './sources.ts'

export function reportResponse(result: ReportResult, format: string | null, i18n: ReportI18n): Response {
  if (!result.ok)
    return new Response(result.error, {
      status: result.status,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    })
  const pdf = format === 'pdf'
  const name = reportFileName(result.report, pdf ? 'pdf' : 'csv')
  const body = pdf ? (reportPdf(result.report, i18n) as BodyInit) : reportCsv(result.report)
  return new Response(body, {
    headers: {
      'content-type': pdf ? 'application/pdf' : 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}
