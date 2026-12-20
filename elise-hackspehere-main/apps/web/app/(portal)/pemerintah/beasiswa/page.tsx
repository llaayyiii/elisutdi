import { FUND_STATE, termLabel } from '@elise/credentials/labels'
import { HandCoinsIcon, LandmarkIcon, UsersIcon, WalletIcon } from 'lucide-react'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Address } from '@/components/address'
import { DataTable } from '@/components/data-table'
import { Card, Empty, Notice, PageHeader, Stat } from '@/components/elise'
import { ExportMenu } from '@/components/export-menu'
import { AckBadge, FundBadge } from '@/components/payment-badges'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { requireUser } from '@/lib/auth'
import { config, programName } from '@/lib/config'
import { getI18n, getT } from '@/lib/i18n'
import { canManageFund } from '@/lib/permissions'
import { exportOptions } from '@/lib/reports/sources'
import { type Batch, type BatchSummary, type Fund, fundApi, fundServices } from '@/lib/services'
import { authorizeBatch, createBatch, createFund, disburseBatch } from '../actions'
import { FunderApplications } from './applications'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.funds.title') }
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

export default async function FundsPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const user = await requireUser('/pemerintah/beasiswa')
  const sp = await searchParams
  const { t, f } = await getI18n()
  const services = fundServices()
  const per = await Promise.all(
    services.map(async f => {
      const api = fundApi(user, f)
      const [funds, batches] = await Promise.all([api.funds(), api.batches()])
      return { funder: f, funds, batches }
    }),
  )
  const funds: (Fund & { funder: (typeof services)[number] })[] = per.flatMap(p =>
    p.funds.ok ? p.funds.data.map(x => ({ ...x, funder: p.funder })) : [],
  )
  const batches: (BatchSummary & { funder: (typeof services)[number] })[] = per.flatMap(p =>
    p.batches.ok ? p.batches.data.map(b => ({ ...b, funder: p.funder })) : [],
  )
  const errors = per.flatMap(p => [p.funds, p.batches].filter(r => !r.ok).map(r => `${p.funder.name}: ${r.ok ? '' : r.error}`))
  const managed = services.filter(f => canManageFund(user, f))
  // batch ids come from each funder's own service, so two funders both have a #1: number batches per fund instead
  const batchNo = new Map<string, number>()
  const perFund = new Map<string, number>()
  for (const b of [...batches].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)) {
    const fund = `${b.funder.code}|${b.fundId}`
    const n = (perFund.get(fund) ?? 0) + 1
    perFund.set(fund, n)
    batchNo.set(`${b.funder.code}#${b.id}`, n)
  }
  const numberOf = (b: { id: number; funder: { code: string } }) => batchNo.get(`${b.funder.code}#${b.id}`) ?? b.id
  const batchLabel = (b: (typeof batches)[number]) =>
    t('pemerintah.funds.batchLabel', { fund: b.fundCode ?? b.fundName ?? b.funder.code, number: numberOf(b) })
  const newest = (xs: typeof batches) => [...xs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  // without a choice in the URL: the newest batch of a fund this user manages, else the newest of all
  const chosen =
    batches.find(b => b.funder.code === one(sp.pemberi) && String(b.id) === one(sp.batch)) ??
    newest(batches.filter(b => managed.some(f => f.code === b.funder.code))) ??
    newest(batches)
  const detail = chosen ? await fundApi(user, chosen.funder).batch(chosen.id) : null
  const fundOf = (b: { fundId: string; funder: { code: string } }) =>
    funds.find(f => f.fund_id === b.fundId && f.funder.code === b.funder.code)

  return (
    <>
      <PageHeader
        label={t('pemerintah.area')}
        title={t('pemerintah.funds.title')}
        actions={
          <ExportMenu
            name="beasiswa"
            action="/pemerintah/ekspor/beasiswa"
            filters={[
              { name: 'pemberi', label: t('pemerintah.funds.export.funder'), options: exportOptions().funders },
              { name: 'semester', label: t('common.word.semester'), options: exportOptions().semesters },
            ]}
          />
        }
      >
        {t('pemerintah.funds.lead')}
      </PageHeader>
      {errors.length > 0 && <Notice>{errors.join(' · ')}</Notice>}
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('pemerintah.funds.stat.funders')}
          icon={<LandmarkIcon />}
          value={services.length}
          hint={t('pemerintah.funds.stat.fundersHint')}
        />
        <Stat
          label={t('pemerintah.funds.stat.funds')}
          icon={<WalletIcon />}
          value={funds.length}
          hint={t('pemerintah.funds.stat.fundsHint')}
        />
        <Stat
          label={t('pemerintah.funds.stat.batches')}
          icon={<HandCoinsIcon />}
          value={batches.length}
          hint={t('pemerintah.funds.stat.batchesHint')}
        />
        <Stat
          label={t('pemerintah.funds.stat.passed')}
          icon={<UsersIcon />}
          value={batches.reduce((n, b) => n + b.counts.eligible, 0)}
          hint={t('pemerintah.funds.stat.passedHint', { count: batches.reduce((n, b) => n + b.counts.held, 0) })}
        />
      </div>

      <FunderApplications user={user} funds={funds} />

      <Card title={t('pemerintah.funds.list.title')} description={t('pemerintah.funds.list.lead')} flush>
        {funds.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.funds.list.empty')}>{t('pemerintah.funds.list.emptyHint')}</Empty>
          </div>
        ) : (
          <DataTable
            name="dana"
            placeholder={t('pemerintah.funds.list.search')}
            facets={[
              { key: 'funder', label: t('pemerintah.funds.col.funder'), options: services.map(x => ({ value: x.code, label: x.name })) },
            ]}
            columns={[
              { key: 'name', label: t('pemerintah.funds.col.fund'), sortable: true },
              { key: 'funder', label: t('pemerintah.funds.col.funder') },
              { key: 'state', label: t('common.word.status') },
              { key: 'created', label: t('pemerintah.funds.col.created'), sortable: true },
            ]}
            rows={funds.map(fund => ({
              id: `${fund.funder.code}:${fund.fund_id}`,
              search: `${fund.name} ${fund.code} ${fund.funder.name}`,
              sort: { name: fund.name, created: fund.created_at },
              facets: { funder: fund.funder.code },
              cells: {
                name: (
                  <div className="min-w-44">
                    <div className="font-medium">{fund.name}</div>
                    <div className="font-mono text-xs text-muted-foreground">{fund.code}</div>
                  </div>
                ),
                funder: fund.funder.name,
                state:
                  fund.state === 'created' ? (
                    <Badge tone="ok">{t('pemerintah.funds.state.created')}</Badge>
                  ) : (
                    <Badge tone={fund.state === 'failed' ? 'bad' : 'warn'}>{fund.state}</Badge>
                  ),
                created: <span className="whitespace-nowrap">{f.dateTime(fund.created_at)}</span>,
              },
            }))}
          />
        )}
      </Card>

      <Card title={t('pemerintah.funds.batches.title')} description={t('pemerintah.funds.batches.lead')} flush>
        {batches.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('pemerintah.funds.batches.empty')} />
          </div>
        ) : (
          <DataTable
            name="batch"
            placeholder={t('pemerintah.funds.batches.search')}
            initialSort={{ key: 'created', dir: 'desc' }}
            columns={[
              { key: 'id', label: t('pemerintah.funds.col.batch') },
              { key: 'fund', label: t('pemerintah.funds.col.fund') },
              { key: 'semester', label: t('common.word.semester') },
              { key: 'counts', label: t('pemerintah.funds.col.counts'), align: 'right' },
              { key: 'paid', label: t('pemerintah.funds.col.paid'), align: 'right' },
              { key: 'created', label: t('pemerintah.funds.col.created'), sortable: true },
            ]}
            rows={batches.map(b => ({
              id: `${b.funder.code}#${b.id}`,
              search: `${b.fundName ?? ''} ${b.funder.name} ${f.semester(b.semester)}`,
              sort: { created: b.createdAt },
              cells: {
                id: (
                  <Link
                    href={`/pemerintah/beasiswa?pemberi=${encodeURIComponent(b.funder.code)}&batch=${b.id}`}
                    className="font-mono whitespace-nowrap text-primary hover:underline"
                    aria-current={chosen === b ? 'true' : undefined}
                  >
                    {batchLabel(b)}
                  </Link>
                ),
                fund: (
                  <div className="min-w-44">
                    <div className="font-medium">{b.fundName ?? b.fundCode ?? '-'}</div>
                    <div className="text-xs text-muted-foreground">{b.funder.name}</div>
                  </div>
                ),
                semester: <span className="whitespace-nowrap">{f.semester(b.semester)}</span>,
                counts: (
                  <span className="tabular-nums">
                    {b.counts.eligible} / {b.counts.held}
                  </span>
                ),
                paid: <span className="tabular-nums">{b.counts.paid}</span>,
                created: <span className="whitespace-nowrap">{f.dateTime(b.createdAt)}</span>,
              },
            }))}
          />
        )}
      </Card>

      {detail && !detail.ok && <Notice>{detail.error}</Notice>}
      {chosen && detail?.ok && (
        <BatchDetail
          batch={detail.data}
          funderName={chosen.funder.name}
          fundName={fundOf(chosen)?.name ?? chosen.fundName}
          funderCode={chosen.funder.code}
          number={numberOf(chosen)}
          manage={canManageFund(user, chosen.funder)}
        />
      )}

      <div className="grid items-start gap-6 xl:grid-cols-2">
        {managed.length === 0 ? (
          <Card title={t('pemerintah.funds.readOnly.title')}>
            <p className="text-sm text-muted-foreground">{t('pemerintah.funds.readOnly.body')}</p>
          </Card>
        ) : (
          managed.map(funder => {
            const own = funds.filter(x => x.funder.code === funder.code && x.state === 'created')
            return (
              <Card
                key={funder.code}
                title={t('pemerintah.funds.newBatch.title', { funder: funder.name })}
                description={t('pemerintah.funds.newBatch.lead')}
                contentClassName="grid gap-6"
              >
                {own.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('pemerintah.funds.newBatch.noFund')}</p>
                ) : (
                  <ActionForm
                    action={createBatch}
                    submitLabel={t('pemerintah.funds.newBatch.submit')}
                    pendingLabel={t('pemerintah.funds.newBatch.pending')}
                    name={`batch-baru-${funder.code.toLowerCase()}`}
                  >
                    <input type="hidden" name="funder" value={funder.code} />
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t('pemerintah.funds.field.fund')} htmlFor={`fund-${funder.code}`}>
                        <Select id={`fund-${funder.code}`} name="fundId" defaultValue={own[0]?.fund_id}>
                          {own.map(x => (
                            <option key={x.fund_id} value={x.fund_id}>
                              {x.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={t('common.word.semester')} htmlFor={`sem-${funder.code}`}>
                        <Select id={`sem-${funder.code}`} name="semester" defaultValue={config().semesters.at(-1)}>
                          {config().semesters.map(s => (
                            <option key={s} value={s}>
                              {f.semester(s)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={t('pemerintah.funds.field.golongan')} htmlFor={`gol-${funder.code}`}>
                        <Input id={`gol-${funder.code}`} name="golongan" type="number" min={0} max={255} defaultValue={3} />
                      </Field>
                      <Field label={t('pemerintah.funds.field.allowance')} htmlFor={`allow-${funder.code}`}>
                        <Input
                          id={`allow-${funder.code}`}
                          name="allowance"
                          inputMode="numeric"
                          defaultValue="950000"
                          className="font-mono"
                        />
                      </Field>
                    </div>
                    <Field
                      label={t('pemerintah.funds.field.nims')}
                      htmlFor={`nims-${funder.code}`}
                      hint={t('pemerintah.funds.field.nimsHint')}
                    >
                      <Textarea
                        id={`nims-${funder.code}`}
                        name="nims"
                        required
                        className="font-mono"
                        placeholder={'2305110002\n2305110003'}
                      />
                    </Field>
                  </ActionForm>
                )}
                <details className="text-sm">
                  <summary className="cursor-pointer text-primary">{t('pemerintah.funds.newFund.summary')}</summary>
                  <ActionForm
                    action={createFund}
                    submitLabel={t('pemerintah.funds.newFund.submit')}
                    pendingLabel={t('pemerintah.funds.newFund.pending')}
                    name={`dana-baru-${funder.code.toLowerCase()}`}
                    className="mt-3"
                  >
                    <input type="hidden" name="funder" value={funder.code} />
                    <div className="grid grid-cols-2 gap-3">
                      <Field label={t('pemerintah.funds.field.code')} htmlFor={`code-${funder.code}`}>
                        <Input
                          id={`code-${funder.code}`}
                          name="code"
                          required
                          placeholder={funder.code === 'PUSLAPDIK' ? 'KIP-KULIAH-2026' : `BEASISWA-${funder.code}-2026`}
                          className="font-mono"
                        />
                      </Field>
                      <Field label={t('pemerintah.funds.field.name')} htmlFor={`name-${funder.code}`}>
                        <Input
                          id={`name-${funder.code}`}
                          name="name"
                          required
                          placeholder={
                            funder.code === 'PUSLAPDIK'
                              ? 'KIP Kuliah 2026'
                              : t('pemerintah.funds.newFund.namePlaceholder', { funder: funder.name })
                          }
                        />
                      </Field>
                    </div>
                  </ActionForm>
                </details>
              </Card>
            )
          })
        )}
      </div>
    </>
  )
}

async function BatchDetail({
  batch,
  funderName,
  funderCode,
  fundName,
  number,
  manage,
}: {
  batch: Batch
  /** position of this batch within its fund */
  number: number
  funderName: string
  funderCode: string
  fundName: string | null
  manage: boolean
}) {
  const { t, f, locale } = await getI18n()
  const eligible = batch.items.filter(i => i.state === 'eligible').length
  const payable = batch.items.filter(i => i.state === 'authorized' || i.state === 'paying' || i.state === 'cancelling').length
  return (
    <Card
      title={t('pemerintah.funds.batchLabel', { fund: fundName ?? t('pemerintah.funds.batch.fallback'), number })}
      description={t('pemerintah.funds.batch.lead', {
        funder: funderName,
        semester: f.semester(batch.semester),
        date: f.dateTime(batch.createdAt),
      })}
      flush
      data-section="batch"
      data-batch={`${funderCode}#${batch.id}`}
      actions={
        manage && (eligible > 0 || payable > 0) ? (
          <div className="flex flex-wrap gap-2">
            {eligible > 0 && (
              <ActionForm
                action={authorizeBatch}
                submitLabel={t('pemerintah.funds.batch.authorize', { count: eligible })}
                pendingLabel={t('pemerintah.funds.batch.authorizing')}
                size="sm"
                name="otorisasi"
              >
                <input type="hidden" name="funder" value={funderCode} />
                <input type="hidden" name="batch" value={batch.id} />
              </ActionForm>
            )}
            {payable > 0 && (
              <ActionForm
                action={disburseBatch}
                submitLabel={t('pemerintah.funds.batch.disburse', { count: payable })}
                pendingLabel={t('pemerintah.funds.batch.disbursing')}
                size="sm"
                name="cairkan"
              >
                <input type="hidden" name="funder" value={funderCode} />
                <input type="hidden" name="batch" value={batch.id} />
              </ActionForm>
            )}
          </div>
        ) : undefined
      }
    >
      <DataTable
        name="penerima"
        placeholder={t('pemerintah.funds.batch.search')}
        facets={[
          {
            key: 'state',
            label: t('common.word.status'),
            options: [
              ...(['AUTHORIZED', 'SETTLED', 'ACKNOWLEDGED', 'DISPUTED', 'CANCELLED'] as const).map(v => ({
                value: v,
                label: termLabel(FUND_STATE[v], locale),
              })),
              { value: 'DITAHAN', label: t('pemerintah.funds.batch.held') },
            ],
          },
        ]}
        columns={[
          { key: 'nim', label: t('common.word.nim') },
          { key: 'result', label: t('pemerintah.funds.batch.col.result') },
          { key: 'chain', label: t('common.word.status') },
          { key: 'ack', label: t('pemerintah.funds.batch.col.ack') },
          { key: 'amount', label: t('pemerintah.funds.batch.col.allowance'), align: 'right' },
          { key: 'wallet', label: t('pemerintah.funds.batch.col.wallet') },
        ]}
        rows={batch.items.map(i => ({
          id: i.nim,
          search: `${i.nim} ${i.program ?? ''}`,
          facets: { state: i.result === 'DITAHAN' ? 'DITAHAN' : (i.onChain ?? 'NONE') },
          cells: {
            nim: (
              <div className="min-w-32">
                <div className="font-mono text-sm">{i.nim}</div>
                <div className="text-xs text-muted-foreground">
                  {i.program ? programName(i.program) : t('pemerintah.funds.batch.notReported')}
                </div>
              </div>
            ),
            result: (
              <div className="grid max-w-80 gap-1">
                <Badge tone={i.result === 'LULUS' ? 'ok' : 'bad'}>
                  {i.result === 'LULUS' ? t('pemerintah.funds.batch.passed') : t('pemerintah.funds.batch.held')}
                </Badge>
                <span className="text-xs text-muted-foreground">{i.cancelReason ?? i.reason}</span>
                {i.error && <span className="text-xs text-bad-foreground">{i.error}</span>}
              </div>
            ),
            chain: i.onChain ? <FundBadge state={i.onChain} /> : <span className="text-muted-foreground">-</span>,
            ack: <AckBadge status={i.acknowledgement} />,
            amount: <span className="whitespace-nowrap tabular-nums">{f.rupiah(i.allowance)}</span>,
            wallet: /^0x0{40}$/.test(i.wallet) ? (
              <span className="text-xs text-muted-foreground">{t('pemerintah.funds.batch.noWallet')}</span>
            ) : (
              <Address value={i.wallet} />
            ),
          },
        }))}
      />
    </Card>
  )
}
