import type { Metadata } from 'next'
import { KwitansiPage } from '@/components/kwitansi-page'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('documents.kwitansi.metaTitle') }
}

export default async function StudentKwitansiPage({
  params,
  searchParams,
}: {
  params: Promise<{ receipt: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const user = await requireUser('/mahasiswa/pembayaran')
  const [{ receipt }, sp] = await Promise.all([params, searchParams])
  return (
    <KwitansiPage
      user={user}
      receipt={receipt}
      kind={sp.jenis === 'refund' ? 'refund' : 'pembayaran'}
      name={user.name}
      back={{ href: '/mahasiswa/pembayaran', label: (await getT())('documents.kwitansi.back.studentPayments') }}
      requireConfirmedRefund
    />
  )
}
