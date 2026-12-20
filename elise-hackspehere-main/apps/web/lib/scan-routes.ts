// Shared bits of the /api/keamanan/* route handlers: JSON answers that are never cached, and the government-only gate.
import { currentUser } from './auth.ts'
import { getT } from './i18n/server.ts'
import type { PortalUser } from './permissions.ts'

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
  })

export const deny = (status: number, error: string) => json({ error }, status)

/** The signed-in government user, or the 401/403 answer to send instead. */
export async function governmentOnly(): Promise<{ user: PortalUser } | { response: Response }> {
  const [user, t] = await Promise.all([currentUser(), getT()])
  if (!user) return { response: deny(401, t('pemerintah.security.api.signIn')) }
  if (user.role !== 'pemerintah') return { response: deny(403, t('pemerintah.security.api.governmentOnly')) }
  return { user }
}
