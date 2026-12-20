'use server'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { type ScanVerifyCheck, type ScanVerifyInit, scannerApi } from '@/lib/services'

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

async function gov(user: { role: string }): Promise<string | null> {
  return user.role === 'pemerintah' ? null : (await getT())('pemerintah.security.error.governmentOnly')
}

export async function verifyInit(url: string): Promise<Result<ScanVerifyInit>> {
  const user = await requireUser()
  const err = await gov(user)
  if (err) return { ok: false, error: err }
  const res = await scannerApi(user).verifyInit(url.trim())
  return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error }
}

export async function verifyCheck(domainOrUrl: string): Promise<Result<ScanVerifyCheck>> {
  const user = await requireUser()
  const err = await gov(user)
  if (err) return { ok: false, error: err }
  const res = await scannerApi(user).verifyCheck(domainOrUrl.trim())
  return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error }
}

export async function startScan(input: { url: string; name?: string; mode: 'recon' | 'active' }): Promise<Result<{ id: string }>> {
  const user = await requireUser()
  const err = await gov(user)
  if (err) return { ok: false, error: err }
  const res = await scannerApi(user).startScan({ url: input.url.trim(), name: input.name?.trim() || undefined, mode: input.mode })
  if (!res.ok) return { ok: false, error: res.error }
  revalidatePath('/pemerintah/keamanan')
  return { ok: true, data: { id: res.data.id } }
}
