// One finding's remediation: GET reads it, PATCH changes status (allowed moves only), owner, deadline or notes. The
// scanner records the signed-in officer as the author of the change.
import { getLocale } from '@/lib/i18n'
import { deny, governmentOnly, json } from '@/lib/scan-routes'
import { REMEDIATION_STATUSES, type RemediationPatch, scannerApi } from '@/lib/services'

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]/remediation'>) {
  const { id, fid } = await ctx.params
  const gate = await governmentOnly()
  if ('response' in gate) return gate.response
  const res = await scannerApi(gate.user).findingRemediation(id, fid, await getLocale())
  return res.ok ? json(res.data) : deny(res.status || 502, res.error)
}

export async function PATCH(req: Request, ctx: RouteContext<'/api/keamanan/[id]/temuan/[fid]/remediation'>) {
  const { id, fid } = await ctx.params
  const gate = await governmentOnly()
  if ('response' in gate) return gate.response
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  // only the four fields go through; the scanner checks them again
  const change: RemediationPatch = {
    ...((REMEDIATION_STATUSES as readonly unknown[]).includes(b.status) ? { status: b.status as RemediationPatch['status'] } : {}),
    ...(typeof b.owner === 'string' ? { owner: b.owner } : {}),
    ...(typeof b.deadline === 'string' || b.deadline === null ? { deadline: b.deadline as string | null } : {}),
    ...(typeof b.notes === 'string' ? { notes: b.notes } : {}),
  }
  const res = await scannerApi(gate.user).updateRemediation(id, fid, change, await getLocale())
  return res.ok ? json(res.data) : deny(res.status || 502, res.error)
}
