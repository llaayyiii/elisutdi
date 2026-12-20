// One finding's full detail (evidence + Markdown report with remediation), fetched
// on demand when a finding card is expanded. Government-only.
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { scannerApi } from '@/lib/services'

const deny = (code: number, msg: string) =>
  new Response(JSON.stringify({ error: msg }), { status: code, headers: { 'content-type': 'application/json' } })

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]'>) {
  const { id, fid } = await ctx.params
  const user = await currentUser()
  const t = await getT()
  if (!user) return deny(401, t('pemerintah.security.api.signIn'))
  if (user.role !== 'pemerintah') return deny(403, t('pemerintah.security.api.governmentOnly'))
  const res = await scannerApi(user).findingDetail(id, fid)
  if (!res.ok) return deny(res.status || 502, res.error)
  return new Response(JSON.stringify(res.data), {
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  })
}
