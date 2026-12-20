// Broadcast: send an instruction to the scan's main agent (steer / ask to retest a fix).
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { scannerApi } from '@/lib/services'

const deny = (code: number, msg: string) =>
  new Response(JSON.stringify({ error: msg }), { status: code, headers: { 'content-type': 'application/json' } })

export async function POST(req: Request, ctx: RouteContext<'/api/keamanan/[id]/broadcast'>) {
  const { id } = await ctx.params
  const user = await currentUser()
  const t = await getT()
  if (!user) return deny(401, t('pemerintah.security.api.signIn'))
  if (user.role !== 'pemerintah') return deny(403, t('pemerintah.security.api.governmentOnly'))
  const body = (await req.json().catch(() => ({}))) as { message?: string }
  const message = (body.message ?? '').trim()
  if (!message) return deny(400, t('pemerintah.security.api.messageRequired'))
  const res = await scannerApi(user).broadcast(id, message)
  if (!res.ok) return deny(res.status || 502, res.error)
  return new Response(JSON.stringify(res.data), { headers: { 'content-type': 'application/json' } })
}
