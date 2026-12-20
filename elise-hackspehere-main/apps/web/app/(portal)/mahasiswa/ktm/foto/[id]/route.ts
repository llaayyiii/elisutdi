// The student's own pas foto (to keep, show or print). The campus-adapter checks again that it is theirs.
import { currentUser } from '@/lib/auth'
import { can } from '@/lib/permissions'
import { photoResponse } from '@/lib/photos'

export async function GET(req: Request, ctx: RouteContext<'/mahasiswa/ktm/foto/[id]'>) {
  const user = await currentUser()
  if (!user || !can(user, 'student.self')) return new Response('Not found', { status: 404 })
  return photoResponse(user, (await ctx.params).id, new URL(req.url).searchParams.has('unduh'))
}
