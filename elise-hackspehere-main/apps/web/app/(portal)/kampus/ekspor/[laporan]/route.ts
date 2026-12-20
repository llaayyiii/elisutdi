// Campus exports (CSV or PDF, in the viewer's language) of the payment book and the objections of the user's own program, with the page's own
// permission and the user's own service tokens. Anyone else gets a 404.
import { currentUser } from '@/lib/auth'
import { getI18n } from '@/lib/i18n'
import { canView } from '@/lib/permissions'
import { reportResponse } from '@/lib/reports/respond'
import { campusReport } from '@/lib/reports/sources'

export async function GET(req: Request, ctx: RouteContext<'/kampus/ekspor/[laporan]'>) {
  const { laporan } = await ctx.params
  const [user, i18n] = await Promise.all([currentUser(), getI18n()])
  if (!user || !canView(user, '/kampus')) return new Response(i18n.t('documents.export.notFound'), { status: 404 })
  const q = new URL(req.url).searchParams
  return reportResponse(await campusReport(user, laporan, q), q.get('format'), i18n)
}
