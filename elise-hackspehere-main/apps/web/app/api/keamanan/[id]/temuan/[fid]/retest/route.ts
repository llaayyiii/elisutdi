// Retest a finding after remediation: GET lists past retests, POST starts one.
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { scannerApi } from '@/lib/services'

const deny = (code: number, msg: string) =>
  new Response(JSON.stringify({ error: msg }), { status: code, headers: { 'content-type': 'application/json' } })
const ok = (data: unknown, code = 200) =>
  new Response(JSON.stringify(data), { status: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]/retest'>) {
  const { id, fid } = await ctx.params
  const user = await currentUser()
  const t = await getT()
  if (!user) return deny(401, t('pemerintah.security.api.signIn'))
  if (user.role !== 'pemerintah') return deny(403, t('pemerintah.security.api.governmentOnly'))
  const res = await scannerApi(user).retests(id, fid)
  if (!res.ok) return deny(res.status || 502, res.error)
  return ok(res.data)
}

export async function POST(req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]/retest'>) {
  const { id, fid } = await ctx.params
  const user = await currentUser()
  const t = await getT()
  if (!user) return deny(401, t('pemerintah.security.api.signIn'))
  if (user.role !== 'pemerintah') return deny(403, t('pemerintah.security.api.governmentOnly'))
  const body = (await req.json().catch(() => ({}))) as { notes?: string }
  const res = await scannerApi(user).startRetest(id, fid, (body.notes ?? '').trim())
  if (!res.ok) return deny(res.status || 502, res.error)
  return ok(res.data, 201)
}
