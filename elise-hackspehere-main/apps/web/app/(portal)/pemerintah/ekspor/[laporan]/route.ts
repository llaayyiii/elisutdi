// Government exports (CSV or PDF, in the viewer's language) of audit-pembayaran, status-prodi and beasiswa, with the page's own permission and
// the user's own service tokens. Anyone else gets a 404.
import { currentUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n'
import { canView } from '@/lib/permissions'
import { reportResponse } from '@/lib/reports/respond'
import { governmentReport } from '@/lib/reports/sources'

export async function GET(req: Request, ctx: RouteContext<'/pemerintah/ekspor/[laporan]'>) {
  const { laporan } = await ctx.params
  const [user, i18n] = await Promise.all([currentUser(), getI18n()])
  if (!user || !canView(user, '/pemerintah')) return new Response(i18n.t('documents.export.notFound'), { status: 404 })
  const q = new URL(req.url).searchParams
  return reportResponse(await governmentReport(user, laporan, q), q.get('format'), i18n)
}
