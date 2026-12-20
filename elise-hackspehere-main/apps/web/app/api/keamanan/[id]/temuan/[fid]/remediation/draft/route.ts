// Fix steps for one finding, in the viewer's language: the cached draft, or a new one from the AI service through the
// scanner (`regenerate: true` asks for a new one even when one is cached).
import { getLocale } from '@/lib/i18n'
import { deny, governmentOnly, json } from '@/lib/scan-routes'
import { scannerApi } from '@/lib/services'

export async function POST(req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]/remediation/draft'>) {
  const { id, fid } = await ctx.params
  const gate = await governmentOnly()
  if ('response' in gate) return gate.response
  const b = (await req.json().catch(() => ({}))) as { regenerate?: unknown }
  const res = await scannerApi(gate.user).draftRemediation(id, fid, await getLocale(), b.regenerate === true)
  return res.ok ? json(res.data) : deny(res.status || 502, res.error)
}
