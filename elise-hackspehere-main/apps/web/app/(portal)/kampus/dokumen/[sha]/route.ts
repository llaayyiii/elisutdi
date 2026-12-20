// Download of one campus document for this program's staff. The campus-adapter decrypts it and decides again; to
// anyone else (signed out, another persona, another program) the document simply does not exist.
import { currentUser } from '@/lib/auth'
import { documentsApi } from '@/lib/documents'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'

const notFound = async () =>
  new Response((await getT())('kampus.documents.notFound'), { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

export async function GET(_req: Request, ctx: RouteContext<'/kampus/dokumen/[sha]'>) {
  const { sha } = await ctx.params
  const user = await currentUser()
  if (!user || !can(user, 'campus.read') || !/^0x[0-9a-fA-F]{64}$/.test(sha)) return notFound()
  const res = await documentsApi(user).download(sha)
  if (!res?.body) return notFound()
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })
  for (const h of ['content-type', 'content-length', 'content-disposition']) {
    const v = res.headers.get(h)
    if (v) headers.set(h, v)
  }
  return new Response(res.body, { headers })
}
