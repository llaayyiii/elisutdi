import { EyeIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import Link from 'next/link'
import { Banner, Card, Empty, Hash, Notice, PageHeader, TechDetails } from '@/components/elise'
import { HolderProofCard } from '@/components/holder-proof'
import { CardStateBadge } from '@/components/ktm-badges'
import { PhotoCrop } from '@/components/photo-crop'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { requireUser } from '@/lib/auth'
import { holderTargets } from '@/lib/chain'
import { campusOf, config, programName } from '@/lib/config'
import { demoSimActive } from '@/lib/demo-mode'
import { type Format, getI18n, getT, rich, type T } from '@/lib/i18n'
import { type Photo, photosApi } from '@/lib/photos'
import { campusApi } from '@/lib/services'
import { uploadPhoto } from './actions'
import { KtmShare } from './share'

const PHOTO_TONE = { pending: 'warn', approved: 'ok', rejected: 'bad', superseded: 'outline' } as const

/** The student's pas foto: the one in use, the one waiting, the last rejection, and a new upload. */
function PhotoCard({ photos, onCard, t, f }: { photos: Photo[]; onCard: string | null; t: T; f: Format }) {
  const approved = photos.find(p => p.state === 'approved')
  const pending = photos.find(p => p.state === 'pending')
  const rejected = photos[0]?.state === 'rejected' ? photos[0] : null
  return (
    <Card title={t('mahasiswa.photo.title')} description={t('mahasiswa.photo.lead')}>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid content-start gap-4">
          {[approved, pending].flatMap(p =>
            p ? (
              <div key={p.id} className="flex gap-4" data-photo={p.id} data-photo-state={p.state}>
                {/* biome-ignore lint/performance/noImgElement: a private photo streamed through the portal, not a static asset */}
                <img
                  src={`/mahasiswa/ktm/foto/${p.id}`}
                  alt={t('mahasiswa.photo.alt')}
                  className="h-32 w-24 rounded-md border object-cover"
                />
                <div className="grid content-start gap-1.5 text-sm">
                  <Badge tone={PHOTO_TONE[p.state]}>{t(`mahasiswa.photo.state.${p.state}`)}</Badge>
                  <span className="text-xs text-muted-foreground">{t('mahasiswa.photo.uploaded', { date: f.dateTime(p.createdAt) })}</span>
                  {p.state === 'approved' && (
                    <span className="text-xs text-muted-foreground">
                      {onCard?.toLowerCase() === p.sha256.toLowerCase() ? t('mahasiswa.photo.onCard') : t('mahasiswa.photo.onNext')}
                    </span>
                  )}
                  <a href={`/mahasiswa/ktm/foto/${p.id}?unduh`} className="text-xs text-primary underline-offset-4 hover:underline">
                    {t('mahasiswa.photo.download')}
                  </a>
                </div>
              </div>
            ) : (
              []
            ),
          )}
          {rejected && (
            <p className="rounded-lg bg-bad px-3.5 py-2.5 text-sm text-bad-foreground" data-photo-state="rejected">
              {t('mahasiswa.photo.rejected', { reason: rejected.reason ?? '' })}
            </p>
          )}
          {!approved && !pending && !rejected && <p className="text-sm text-muted-foreground">{t('mahasiswa.photo.none')}</p>}
        </div>
        <PhotoCrop action={uploadPhoto} />
      </div>
    </Card>
  )
}

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.card.metaTitle') }
}

export default async function StudentCardPage() {
  const user = await requireUser('/mahasiswa/ktm')
  const { t, f } = await getI18n()
  const api = campusApi(user)
  const [list, photos] = await Promise.all([api.cards(), photosApi(user).list()])
  const cards = list.ok ? list.data : []
  // the card to show: the newest one still in force (active or merely expired), else the newest at all
  const current = cards.find(c => c.state === 'AKTIF' || c.state === 'KEDALUWARSA') ?? cards[0]
  const detail = current ? await api.card(current.cardId) : null
  const older = cards.filter(c => c !== current)
  const campus = campusOf(user.program)?.campus ?? user.program ?? 'Kampus'
  const target = holderTargets()
  let demoOrigin: string | undefined
  if (demoSimActive()) {
    const h = await headers()
    const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'elisutdi.vercel.app'
    const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https')
    demoOrigin = `${proto}://${host}`
  }

  return (
    <>
      <PageHeader
        label={t('mahasiswa.label', { nim: user.nim ?? '' })}
        title={t('mahasiswa.card.title')}
        actions={
          <Link href="/mahasiswa/akses" className={buttonVariants({ variant: 'outline', size: 'sm' })} data-link="akses">
            <EyeIcon />
            {t('mahasiswa.access.link.card')}
          </Link>
        }
      >
        {t('mahasiswa.card.lead')}
      </PageHeader>
      {!list.ok ? (
        <Notice>{list.error}</Notice>
      ) : !current ? (
        <Empty title={t('mahasiswa.card.none')}>
          {user.wallet ? t('mahasiswa.card.noneWallet', { program: programName(user.program ?? '') }) : t('mahasiswa.card.noneNoWallet')}
        </Empty>
      ) : !detail?.ok ? (
        <Notice>{detail?.error ?? t('mahasiswa.card.loadFailed')}</Notice>
      ) : (
        <>
          {detail.data.state === 'KEDALUWARSA' && (
            <Banner tone="warn">{t('mahasiswa.card.expired', { date: f.date(detail.data.validUntil) })}</Banner>
          )}
          {(detail.data.state === 'DICABUT' || detail.data.state === 'DIGANTIKAN') && (
            <Banner tone="bad">
              {detail.data.state === 'DICABUT'
                ? t('mahasiswa.card.revoked', { reason: detail.data.revoked?.reason ?? t('mahasiswa.card.revokedNoReason') })
                : t('mahasiswa.card.replaced', { id: String(detail.data.replacedBy) })}
            </Banner>
          )}
          <Card
            title={
              <span className="flex flex-wrap items-center gap-2">
                {t('mahasiswa.card.cardTitle', { id: String(detail.data.cardId) })} <CardStateBadge state={detail.data.state} />
              </span>
            }
            description={t('mahasiswa.card.description', {
              date: f.date(detail.data.validUntil),
              semester: f.semester(detail.data.semester),
            })}
          >
            <KtmShare detail={detail.data} campus={campus} verifierUrl={config().verifierUrl} demoOrigin={demoOrigin} />
            <TechDetails
              className="mt-6"
              rows={[
                [t('mahasiswa.card.tech.holder'), <Hash key="h" value={detail.data.holder} head={12} tail={10} />],
                [t('mahasiswa.card.tech.issuer'), <Hash key="i" value={detail.data.package.claims.issuer} head={12} tail={10} />],
                [t('mahasiswa.card.tech.tx'), <Hash key="t" value={detail.data.issueTx} head={12} tail={10} />],
              ]}
            />
          </Card>
          {target && (detail.data.state === 'AKTIF' || detail.data.state === 'KEDALUWARSA') && (
            <StudentWallet user={user}>
              <HolderProofCard
                credential={{
                  kind: 'card',
                  id: detail.data.cardId,
                  holder: detail.data.holder as `0x${string}`,
                  chainId: target.chainId,
                  contract: target.cards,
                }}
              />
            </StudentWallet>
          )}
        </>
      )}
      {photos.ok ? (
        <PhotoCard
          photos={photos.data}
          onCard={detail?.ok ? (detail.data.package.disclosures.find(d => d.field === 'foto')?.value ?? null) : null}
          t={t}
          f={f}
        />
      ) : (
        <Notice>{t('mahasiswa.card.photoError', { error: photos.error })}</Notice>
      )}
      {older.length > 0 && (
        <Card title={t('mahasiswa.card.older')} contentClassName="grid gap-2 text-sm">
          {older.map(c => (
            <p key={c.cardId} className="flex flex-wrap items-center gap-2">
              {t('mahasiswa.card.cardTitle', { id: String(c.cardId) })} <CardStateBadge state={c.state} />
              <span className="text-muted-foreground">
                {c.revoked
                  ? c.revoked.reason
                  : c.replacedBy
                    ? t('mahasiswa.card.olderReplaced', { id: String(c.replacedBy) })
                    : t('mahasiswa.card.olderValid', { date: f.date(c.validUntil) })}
              </span>
            </p>
          ))}
        </Card>
      )}
      <p className="text-xs text-muted-foreground">
        {rich(t('mahasiswa.card.walletHint'), {
          link: c => (
            <Link href="/mahasiswa/pembayaran" className="text-primary hover:underline">
              {c}
            </Link>
          ),
        })}
      </p>
    </>
  )
}
