// The supporting document of one scholarship application, for the officers of the funder that received it. The
// funder's service decrypts it and decides again; to anyone else the document simply does not exist.
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { canManageFund } from '@/lib/permissions'
import { scholarshipApi } from '@/lib/scholarships'
import { fundService } from '@/lib/services'

const notFound = async () =>
  new Response((await getT())('errors.notFound.title'), { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

export async function GET(_req: Request, ctx: RouteContext<'/pemerintah/beasiswa/berkas/[funder]/[id]'>) {
  const { funder: code, id } = await ctx.params
  const user = await currentUser()
  const funder = fundService(decodeURIComponent(code))
  if (!user || !funder || !canManageFund(user, funder) || !/^\d{1,9}$/.test(id)) return notFound()
  const res = await scholarshipApi(user, funder).document(Number(id))
  if (!res?.body) return notFound()
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h)
    if (v) headers.set(h, v)
  }
  return new Response(res.body, { headers })
}
