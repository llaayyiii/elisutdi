// Remediation of every finding of one scan, with drafts in the viewer's language.
import { getLocale } from '@/lib/i18n'
import { deny, governmentOnly, json } from '@/lib/scan-routes'
import { scannerApi } from '@/lib/services'

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]/remediation'>) {
  const { id } = await ctx.params
  const gate = await governmentOnly()
  if ('response' in gate) return gate.response
  const res = await scannerApi(gate.user).remediation(id, await getLocale())
  return res.ok ? json(res.data) : deny(res.status || 502, res.error)
}
