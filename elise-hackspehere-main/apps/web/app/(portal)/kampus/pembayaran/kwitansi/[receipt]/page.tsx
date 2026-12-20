import type { Metadata } from 'next'
import { KwitansiPage } from '@/components/kwitansi-page'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { campusApi, gatewayApi } from '@/lib/services'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('documents.kwitansi.metaTitle') }
}

export default async function CampusKwitansiPage({
  params,
  searchParams,
}: {
  params: Promise<{ receipt: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const user = await requireUser('/kampus/pembayaran')
  const [{ receipt }, sp] = await Promise.all([params, searchParams])
  // the payer's name from SIAKAD, for a receipt of this program
  const detail = await gatewayApi(user).receipt(receipt)
  const nim = detail.ok ? detail.data.nim : null
  let name: string | undefined
  if (nim) {
    const rec = await campusApi(user).student(nim)
    name = rec.ok ? rec.data.name : undefined
  }
  return (
    <KwitansiPage
      user={user}
      receipt={receipt}
      kind={sp.jenis === 'refund' ? 'refund' : 'pembayaran'}
      name={name}
      back={{ href: '/kampus/pembayaran', label: (await getT())('documents.kwitansi.back.campusBook') }}
    />
  )
}
