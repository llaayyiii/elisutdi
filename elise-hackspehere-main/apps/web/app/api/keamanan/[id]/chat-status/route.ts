// Whether the scan's Main Agent is working right now, for the "Main Agent active" indicator in the AI session chat.
// When the scanner cannot be reached the answer is still 200 with `running: false` and `available: false`, so the
// chat keeps showing the scan's own state instead of an error.
import { governmentOnly, json } from '@/lib/scan-routes'
import { scannerApi } from '@/lib/services'

export async function GET(_req: Request, ctx: RouteContext<'/api/keamanan/[id]/chat-status'>) {
  const { id } = await ctx.params
  const gate = await governmentOnly()
  if ('response' in gate) return gate.response
  const res = await scannerApi(gate.user).chatStatus(id)
  return res.ok ? json({ running: !!res.data?.running, available: true }) : json({ running: false, available: false, error: res.error })
}
