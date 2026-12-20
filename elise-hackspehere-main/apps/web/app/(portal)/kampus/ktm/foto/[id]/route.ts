// A pas foto of this program's student, for the campus staff reviewing it. To anyone else it does not exist.
import { currentUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { photoResponse } from '@/lib/photos'

export async function GET(_req: Request, ctx: RouteContext<'/kampus/ktm/foto/[id]'>) {
  const user = await currentUser()
  if (!user || !can(user, 'campus.read')) return new Response((await getT())('kampus.cards.notFound'), { status: 404 })
  return photoResponse(user, (await ctx.params).id, false)
}
