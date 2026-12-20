import type { Metadata } from 'next'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { loadScanDetail } from './load'
import { ScanDetail } from './scan-detail'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('pemerintah.scan.metaTitle') }
}

export default async function ScanDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser('/pemerintah/keamanan')
  const data = await loadScanDetail(user, id)
  // Header, tabs and the live-updating body are one client component, so the
  // status badge in the header follows the same polling as the tabs.
  return <ScanDetail initial={data} />
}
