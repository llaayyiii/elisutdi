// Pas foto for the KTM through the program's campus-adapter: the student uploads (already cropped to 3:4 in the
// browser), the campus approves or rejects, and the file is served back only to that student and the program's staff.
// The portal stores nothing; it forwards with the signed-in user's token and the campus decides again.
import { demoCampusSim } from './demo-mode.ts'
import { decideDemoPhoto, demoPhotoFileResponse, listDemoPhotos, uploadDemoPhoto } from './demo-photos.ts'
import { json, request, target } from './documents.ts'
import type { PlainKey } from './i18n/messages/index.ts'
import { getT } from './i18n/server.ts'
import type { PortalUser } from './permissions.ts'

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024
/** Output of the browser crop: 3 × 4, 600 × 800 pixels. */
export const PHOTO_SIZE = { width: 600, height: 800 } as const

export type PhotoState = 'pending' | 'approved' | 'rejected' | 'superseded'
export type Photo = {
  id: number
  nim: string
  sha256: string
  mime: 'image/jpeg' | 'image/png'
  size: number
  width: number
  height: number
  state: PhotoState
  reason: string | null
  uploadedBy: string
  decidedBy: string | null
  decidedAt: string | null
  createdAt: string
}

/** Catalog key of each photo state: t(PHOTO_STATE_KEY[state]). */
export const PHOTO_STATE_KEY: Record<PhotoState, PlainKey> = {
  pending: 'common.cards.photoState.pending',
  approved: 'common.cards.photoState.approved',
  rejected: 'common.cards.photoState.rejected',
  superseded: 'common.cards.photoState.superseded',
}

export function photosApi(user: PortalUser) {
  const t = target(user)
  const sim = !t && demoCampusSim(user.program)
  return {
    list: () =>
      t
        ? json<Photo[]>(t, user, '/photos')
        : sim
          ? listDemoPhotos(user).then(data => ({ ok: true as const, data }))
          : json<Photo[]>(t, user, '/photos'),
    upload(file: Blob) {
      if (!t && sim) return uploadDemoPhoto(user, file)
      const form = new FormData()
      form.set('file', file, 'pas-foto')
      return json<Photo>(t, user, '/photos', { method: 'POST', body: form })
    },
    approve: (id: number) =>
      !t && sim
        ? decideDemoPhoto(user, id, 'approved')
        : json<Photo>(t, user, `/photos/${id}/approve`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }),
    reject: (id: number, reason: string) =>
      !t && sim
        ? decideDemoPhoto(user, id, 'rejected', reason)
        : json<Photo>(t, user, `/photos/${id}/reject`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reason }),
          }),
    /** The decrypted photo as the campus serves it, or null (not found, not allowed, unreachable). */
    async file(id: number): Promise<Response | null> {
      if (!t) return sim ? demoPhotoFileResponse(user, id) : null
      try {
        const res = await request(t, user, `/photos/${id}/file`)
        return res.ok ? res : null
      } catch {
        return null
      }
    },
  }
}

/** Route handler body for a photo download: the campus's answer passed through, or a plain 404. */
export async function photoResponse(user: PortalUser, idRaw: string, download: boolean) {
  const id = Number(idRaw)
  const res = Number.isInteger(id) && id > 0 ? await photosApi(user).file(id) : null
  if (!res?.body)
    return new Response((await getT())('kampus.cards.notFound'), { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' })
  for (const h of ['content-type', 'content-length']) {
    const v = res.headers.get(h)
    if (v) headers.set(h, v)
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? `pas-foto-${id}.jpg`
  headers.set('content-disposition', `${download ? 'attachment' : 'inline'}; filename="${name}"`)
  return new Response(res.body, { headers })
}
