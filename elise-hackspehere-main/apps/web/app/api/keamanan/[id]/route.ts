// Live polling endpoint for the scan-detail page: returns one scan's full detail
// as JSON so the client can refresh every few seconds ("watch the AI work").
// Government-only, same as the page.

import { loadScanDetail } from '@/app/(portal)/pemerintah/keamanan/[id]/load'
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'

const deny = (code: number, msg: string) =>
  new Response(JSON.stringify({ error: msg }), { status: code, headers: { 'content-type': 'application/json' } })

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]'>) {
  const { id } = await ctx.params
  const user = await currentUser()
  const t = await getT()
  if (!user) return deny(401, t('pemerintah.security.api.signIn'))
  if (user.role !== 'pemerintah') return deny(403, t('pemerintah.security.api.governmentOnly'))
  const data = await loadScanDetail(user, id)
  return new Response(JSON.stringify(data), {
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  })
}
