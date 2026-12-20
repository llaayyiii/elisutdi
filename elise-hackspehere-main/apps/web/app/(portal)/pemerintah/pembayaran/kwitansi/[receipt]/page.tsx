import type { Metadata } from 'next'
import { KwitansiPage } from '@/components/kwitansi-page'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('documents.kwitansi.metaTitle') }
}

/** The government sees the same kwitansi; a clean payment comes back redacted (no NIM, no verifier link). */
export default async function GovernmentKwitansiPage({
  params,
  searchParams,
}: {
  params: Promise<{ receipt: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const user = await requireUser('/pemerintah/pembayaran')
  const [{ receipt }, sp] = await Promise.all([params, searchParams])
  return (
    <KwitansiPage
      user={user}
      receipt={receipt}
      kind={sp.jenis === 'refund' ? 'refund' : 'pembayaran'}
      back={{ href: '/pemerintah/pembayaran', label: (await getT())('documents.kwitansi.back.audit') }}
    />
  )
}
