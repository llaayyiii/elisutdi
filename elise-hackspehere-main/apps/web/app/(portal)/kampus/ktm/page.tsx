import { CARD_STATE, termLabel } from '@elise/credentials/labels'
import { BanIcon, HourglassIcon, IdCardIcon, UserPlusIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { ActionForm } from '@/components/action-form'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Hash, Notice, PageHeader, Stat } from '@/components/elise'
import { CardStateBadge } from '@/components/ktm-badges'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select } from '@/components/ui/input'
import { portalDb, requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { getI18n } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { PHOTO_STATE_KEY, photosApi } from '@/lib/photos'
import { type CardState, campusApi } from '@/lib/services'
import { issueCard, renewCard, revokeCard } from '../actions'
import { approvePhoto, rejectPhoto } from './actions'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).t('kampus.cards.metaTitle') }
}

export default async function CampusCardsPage() {
  const user = await requireUser('/kampus/ktm')
  const { t, f, locale } = await getI18n()
  const siakadWord = (s: 'aktif' | 'cuti' | 'keluar' | 'lulus') => t(`kampus.cards.siakad.${s}`)
  const api = campusApi(user)
  const [cards, students, photos] = await Promise.all([api.cards(), api.siakadStudents(), photosApi(user).list()])
  const admin = can(user, 'card.issue')
  const reviewer = can(user, 'photo.review')
  const pendingPhotos = photos.ok ? photos.data.filter(p => p.state === 'pending') : []
  const decidedPhotos = photos.ok ? photos.data.filter(p => p.state === 'approved' || p.state === 'rejected').slice(0, 10) : []
  const db = await portalDb()

  const list = cards.ok ? cards.data : []
  const live = new Set(list.filter(c => c.state === 'AKTIF' || c.state === 'KEDALUWARSA').map(c => c.nim))
  const roster = students.ok ? students.data : []
  const eligible = roster.filter(s => (s.status === 'aktif' || s.status === 'cuti') && !live.has(s.nim))
  const count = (s: CardState) => list.filter(c => c.state === s).length
  // the holder's status now, from SIAKAD; the card's own status is only what it said on the day it was issued
  const siakadStatus = new Map(roster.map(s => [s.nim, s.status]))
  const siakadLabel = new Map(roster.map(s => [s.nim, siakadWord(s.status)]))
  const wallets = new Map(
    await Promise.all(eligible.map(async s => [s.nim, user.program ? await db.walletOf(user.program, s.nim, 'card') : null] as const)),
  )
  const ready = eligible.filter(s => wallets.get(s.nim))

  return (
    <>
      <PageHeader label={programName(user.program ?? '')} title={t('kampus.cards.title')}>
        {t('kampus.cards.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={termLabel(CARD_STATE.AKTIF, locale)}
          icon={<IdCardIcon />}
          value={cards.ok ? count('AKTIF') : '-'}
          hint={t('kampus.cards.stat.activeHint')}
        />
        <Stat
          label={t('kampus.cards.stat.needs')}
          icon={<UserPlusIcon />}
          value={students.ok ? eligible.length : '-'}
          hint={t('kampus.cards.stat.needsHint')}
        />
        <Stat
          label={termLabel(CARD_STATE.KEDALUWARSA, locale)}
          icon={<HourglassIcon />}
          value={cards.ok ? count('KEDALUWARSA') : '-'}
          hint={t('kampus.cards.stat.expiredHint')}
        />
        <Stat
          label={termLabel(CARD_STATE.DICABUT, locale)}
          icon={<BanIcon />}
          value={cards.ok ? count('DICABUT') : '-'}
          hint={t('kampus.cards.stat.revokedHint')}
        />
      </div>

      <Card
        title={t('kampus.cards.issued.title')}
        description={cards.ok ? t('kampus.cards.issued.summary', { count: list.length, replaced: count('DIGANTIKAN') }) : undefined}
        flush
      >
        {!cards.ok ? (
          <div className="px-5 pb-5">
            <Notice>{cards.error}</Notice>
          </div>
        ) : list.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.cards.empty.title')}>{t('kampus.cards.empty.body')}</Empty>
          </div>
        ) : (
          <DataTable
            name="ktm"
            placeholder={t('kampus.cards.search')}
            initialSort={{ key: 'id', dir: 'desc' }}
            facets={[
              {
                key: 'state',
                label: t('kampus.cards.facet.state'),
                options: (['AKTIF', 'KEDALUWARSA', 'DICABUT', 'DIGANTIKAN'] as const).map(s => ({
                  value: s,
                  label: termLabel(CARD_STATE[s], locale),
                })),
              },
            ]}
            columns={[
              { key: 'id', label: t('kampus.cards.col.no'), sortable: true },
              { key: 'student', label: t('kampus.cards.col.student'), sortable: true },
              { key: 'basis', label: t('kampus.cards.col.basis') },
              { key: 'until', label: t('kampus.cards.col.until'), sortable: true },
              { key: 'state', label: t('kampus.cards.col.status') },
              ...(admin ? [{ key: 'actions', label: '', align: 'right' as const }] : []),
            ]}
            rows={list.map(c => ({
              id: String(c.cardId),
              search: `${c.name} ${c.nim}`,
              sort: { id: c.cardId, student: c.name, until: c.validUntil },
              facets: { state: c.state },
              cells: {
                id: <span className="font-mono">#{c.cardId}</span>,
                student: (
                  <div className="min-w-40" data-nim={c.nim}>
                    <div className="font-medium whitespace-nowrap">{c.name}</div>
                    <div className="text-xs text-muted-foreground">
                      <span className="font-mono">{c.nim}</span>
                      {siakadStatus.has(c.nim) ? (
                        <span data-siakad-status={siakadStatus.get(c.nim)}>
                          {' · '}
                          {t('kampus.cards.siakadNow', { status: siakadLabel.get(c.nim) ?? '' })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ),
                basis: <span className="whitespace-nowrap">{f.semester(c.semester)}</span>,
                until: <span className="whitespace-nowrap">{f.dateTime(c.validUntil)}</span>,
                state: (
                  <div className="grid gap-1">
                    <CardStateBadge state={c.state} />
                    {c.revoked && <span className="max-w-48 text-xs text-muted-foreground">{c.revoked.reason}</span>}
                    {c.replacedBy && (
                      <span className="text-xs text-muted-foreground">{t('kampus.cards.replacedBy', { id: c.replacedBy })}</span>
                    )}
                  </div>
                ),
                actions:
                  c.state === 'AKTIF' || c.state === 'KEDALUWARSA' ? (
                    <div className="flex flex-col items-end gap-2 text-left">
                      <ActionForm
                        action={renewCard}
                        submitLabel={t('kampus.cards.renew')}
                        pendingLabel={t('kampus.cards.renewing')}
                        variant="outline"
                        size="sm"
                        name={`perpanjang-${c.cardId}`}
                      >
                        <input type="hidden" name="cardId" value={c.cardId} />
                      </ActionForm>
                      <RowAction label={t('kampus.cards.revoke')} destructive>
                        <ActionForm
                          action={revokeCard}
                          submitLabel={t('kampus.cards.revoke.submit')}
                          pendingLabel={t('kampus.cards.revoke.pending')}
                          variant="destructive"
                          size="sm"
                          className="mt-2 w-64"
                          name={`cabut-ktm-${c.cardId}`}
                        >
                          <input type="hidden" name="cardId" value={c.cardId} />
                          <Field label={t('kampus.cards.revoke.reason')} htmlFor={`ktm-reason-${c.cardId}`}>
                            <Input id={`ktm-reason-${c.cardId}`} name="reason" required maxLength={1000} />
                          </Field>
                        </ActionForm>
                      </RowAction>
                    </div>
                  ) : null,
              },
            }))}
          />
        )}
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card title={t('kampus.cards.candidates.title')} description={t('kampus.cards.candidates.lead')} flush>
          {!students.ok ? (
            <div className="px-5 pb-5">
              <Notice>{students.error}</Notice>
            </div>
          ) : eligible.length === 0 ? (
            <div className="px-5 pb-5">
              <Empty title={t('kampus.cards.candidates.empty')} />
            </div>
          ) : (
            <DataTable
              name="calon-ktm"
              placeholder={t('kampus.cards.search')}
              columns={[
                { key: 'student', label: t('kampus.cards.col.student'), sortable: true },
                { key: 'status', label: t('kampus.cards.col.siakad') },
                { key: 'wallet', label: t('kampus.cards.col.wallet') },
              ]}
              rows={eligible.map(s => ({
                id: s.nim,
                search: `${s.name} ${s.nim}`,
                sort: { student: s.name },
                cells: {
                  student: (
                    <div className="min-w-40" data-nim={s.nim}>
                      <div className="font-medium whitespace-nowrap">{s.name}</div>
                      <div className="font-mono text-xs text-muted-foreground">
                        {t('kampus.cards.candidates.intake', { nim: s.nim, year: s.angkatan })}
                      </div>
                    </div>
                  ),
                  status: <Badge tone={s.status === 'aktif' ? 'ok' : 'warn'}>{siakadWord(s.status)}</Badge>,
                  wallet: wallets.get(s.nim) ? (
                    <Hash value={wallets.get(s.nim)} />
                  ) : (
                    <span className="text-xs text-muted-foreground">{t('kampus.cards.candidates.noWallet')}</span>
                  ),
                },
              }))}
            />
          )}
        </Card>

        <Card title={t('kampus.cards.issue.title')} description={t('kampus.cards.issue.lead')}>
          {!admin ? (
            <p className="text-sm text-muted-foreground">{t('kampus.cards.issue.adminOnly')}</p>
          ) : (
            <ActionForm
              action={issueCard}
              submitLabel={t('kampus.cards.issue.submit')}
              pendingLabel={t('kampus.cards.issue.pending')}
              name="terbitkan-ktm"
            >
              <Field
                label={t('kampus.cards.issue.student')}
                htmlFor="ktm-nim"
                hint={ready.length ? t('kampus.cards.issue.hintReady') : t('kampus.cards.issue.hintNone')}
              >
                <Select id="ktm-nim" name="nim" required defaultValue="">
                  <option value="" disabled>
                    {t('kampus.cards.issue.pick')}
                  </option>
                  {ready.map(s => (
                    <option key={s.nim} value={s.nim}>
                      {t('kampus.cards.issue.option', { nim: s.nim, name: s.name, status: siakadWord(s.status) })}
                    </option>
                  ))}
                </Select>
              </Field>
            </ActionForm>
          )}
        </Card>
      </div>

      <Card title={t('kampus.cards.photos.title')} description={t('kampus.cards.photos.lead')} flush>
        {!photos.ok ? (
          <div className="px-5 pb-5">
            <Notice>{photos.error}</Notice>
          </div>
        ) : pendingPhotos.length === 0 && decidedPhotos.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.cards.photos.empty.title')}>{t('kampus.cards.photos.empty.body')}</Empty>
          </div>
        ) : (
          <ul className="grid gap-0 divide-y" data-photo-review>
            {[...pendingPhotos, ...decidedPhotos].map(p => {
              const name = roster.find(s => s.nim === p.nim)?.name ?? p.nim
              return (
                <li key={p.id} className="flex flex-wrap items-start gap-4 px-(--card-spacing) py-4" data-photo={p.id} data-nim={p.nim}>
                  {/* biome-ignore lint/performance/noImgElement: a private photo streamed through the portal, not a static asset */}
                  <img
                    src={`/kampus/ktm/foto/${p.id}`}
                    alt={t('kampus.cards.photos.alt', { name })}
                    className="h-32 w-24 rounded-md border object-cover"
                  />
                  <div className="grid min-w-48 flex-1 content-start gap-1.5 text-sm">
                    <div className="font-medium">{name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{p.nim}</div>
                    <Badge tone={p.state === 'pending' ? 'warn' : p.state === 'approved' ? 'ok' : 'bad'} data-photo-state={p.state}>
                      {t(PHOTO_STATE_KEY[p.state])}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {p.decidedBy
                        ? t('kampus.cards.photos.uploadedDecided', {
                            date: f.dateTime(p.createdAt),
                            width: p.width,
                            height: p.height,
                            who: p.decidedBy,
                          })
                        : t('kampus.cards.photos.uploaded', { date: f.dateTime(p.createdAt), width: p.width, height: p.height })}
                    </span>
                    {p.reason && (
                      <span className="text-xs text-muted-foreground">{t('kampus.cards.photos.reason', { reason: p.reason })}</span>
                    )}
                  </div>
                  {reviewer && p.state === 'pending' && (
                    <div className="flex flex-col items-end gap-2">
                      <ActionForm
                        action={approvePhoto}
                        submitLabel={t('kampus.cards.photos.approve')}
                        pendingLabel={t('kampus.cards.photos.saving')}
                        size="sm"
                        name={`setujui-foto-${p.id}`}
                      >
                        <input type="hidden" name="id" value={p.id} />
                      </ActionForm>
                      <RowAction label={t('kampus.cards.photos.reject')} destructive>
                        <ActionForm
                          action={rejectPhoto}
                          submitLabel={t('kampus.cards.photos.reject.submit')}
                          pendingLabel={t('kampus.cards.photos.saving')}
                          variant="destructive"
                          size="sm"
                          className="mt-2 w-64"
                          name={`tolak-foto-${p.id}`}
                        >
                          <input type="hidden" name="id" value={p.id} />
                          <Field label={t('kampus.cards.photos.reject.reason')} htmlFor={`foto-reason-${p.id}`}>
                            <Input id={`foto-reason-${p.id}`} name="reason" required maxLength={500} />
                          </Field>
                        </ActionForm>
                      </RowAction>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </>
  )
}
