import Link from 'next/link'
import { DataTable } from '@/components/data-table'
import { Card, Hash, Notice, PageHeader } from '@/components/elise'
import { ProposalStateBadge } from '@/components/governance'
import { OneTimeLinkForm } from '@/components/one-time-link'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/input'
import { portalDb, requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { governanceView } from '@/lib/governance'
import { getI18n, getT } from '@/lib/i18n'
import { onboardingPrograms } from '@/lib/onboarding'
import { createCampusAdmin } from './actions'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.programs.metaTitle') }
}

export default async function ProgramsPage() {
  await requireUser('/pemerintah/prodi')
  const { t, f } = await getI18n()
  const chainLabel = (c: 'terdaftar' | 'dibekukan' | 'diusulkan') => t(`pemerintah.programs.chain.${c}`)
  const [view, db] = await Promise.all([governanceView(), portalDb()])
  const admins = view.ok ? await db.campusAdmins() : []
  const waitingIds = new Set(
    (await Promise.all(admins.map(async a => ((await db.openLinkOf(a.id)) ? a.id : null)))).filter((id): id is number => id !== null),
  )
  const programs = view.ok ? onboardingPrograms(view.report, admins, id => waitingIds.has(id)) : []

  return (
    <>
      <PageHeader label={t('pemerintah.programs.label')} title={t('pemerintah.programs.title')}>
        {t('pemerintah.programs.lead')}
      </PageHeader>
      {!view.ok && <Notice>{view.error}</Notice>}

      <Card title={t('pemerintah.programs.steps.title')} description={t('pemerintah.programs.steps.lead')}>
        <ol className="grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4" data-steps>
          {[
            [t('pemerintah.programs.steps.key.title'), t('pemerintah.programs.steps.key.body')],
            [
              t('pemerintah.programs.steps.proposal.title'),
              view.ok
                ? t('pemerintah.programs.steps.proposal.bodyDelay', { delay: f.duration(view.delay) })
                : t('pemerintah.programs.steps.proposal.body'),
            ],
            [t('pemerintah.programs.steps.service.title'), t('pemerintah.programs.steps.service.body')],
            [t('pemerintah.programs.steps.admin.title'), t('pemerintah.programs.steps.admin.body')],
          ].map(([title, body], i) => (
            <li key={title} className="grid content-start gap-1 rounded-lg border p-3">
              <span className="font-mono text-xs text-muted-foreground">{i + 1}</span>
              <span className="font-medium">{title}</span>
              <span className="text-muted-foreground">{body}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4">
          <Link href="/pemerintah/tata-kelola?templat=registerProgram" className={buttonVariants({ variant: 'outline' })}>
            {t('pemerintah.programs.propose')}
          </Link>
        </div>
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <Card
          title={t('pemerintah.programs.list.title')}
          description={t('pemerintah.programs.list.lead', { count: programs.length })}
          flush
        >
          <DataTable
            name="prodi"
            placeholder={t('pemerintah.programs.list.search')}
            initialSort={{ key: 'code', dir: 'asc' }}
            facets={[
              {
                key: 'chain',
                label: t('common.word.status'),
                options: (['terdaftar', 'diusulkan', 'dibekukan'] as const).map(v => ({ value: v, label: chainLabel(v) })),
              },
            ]}
            empty={t('pemerintah.programs.list.empty')}
            columns={[
              { key: 'code', label: t('pemerintah.programs.col.program'), sortable: true },
              { key: 'chain', label: t('pemerintah.programs.col.chain') },
              { key: 'service', label: t('pemerintah.programs.col.service') },
              { key: 'admins', label: t('pemerintah.programs.col.admins') },
              { key: 'check', label: '', align: 'right' },
            ]}
            rows={programs.map(p => ({
              id: p.programId,
              search: p.code,
              sort: { code: p.code },
              facets: { chain: p.chain },
              cells: {
                code: (
                  <div className="min-w-40" data-program={p.code}>
                    <div className="font-medium">{programName(p.code)}</div>
                    <div className="font-mono text-xs text-muted-foreground">{p.code}</div>
                  </div>
                ),
                chain: (
                  <div className="grid gap-1" data-chain={p.chain}>
                    <Badge tone={p.chain === 'terdaftar' ? 'ok' : p.chain === 'diusulkan' ? 'info' : 'warn'}>{chainLabel(p.chain)}</Badge>
                    {p.proposal && p.chain === 'diusulkan' && (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        {t('pemerintah.programs.proposalRef', { id: p.proposal.id })} <ProposalStateBadge state={p.proposal.state} />
                      </span>
                    )}
                    {p.issuer && <Hash value={p.issuer} />}
                  </div>
                ),
                service: p.service ? (
                  <Badge tone="ok">{t('pemerintah.programs.service.connected')}</Badge>
                ) : (
                  <Badge tone="outline">{t('pemerintah.programs.service.none')}</Badge>
                ),
                admins: p.admins.length ? (
                  <ul className="grid gap-0.5 text-xs">
                    {p.admins.map(a => (
                      <li key={a.login} className="font-mono">
                        {!a.active
                          ? t('pemerintah.programs.admin.inactive', { login: a.login })
                          : a.waiting
                            ? t('pemerintah.programs.admin.waiting', { login: a.login })
                            : a.login}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-xs text-muted-foreground">{t('pemerintah.programs.admin.none')}</span>
                ),
                check: (
                  <Link
                    href={`/pemerintah/prodi/periksa?kode=${encodeURIComponent(p.code)}`}
                    className="text-sm whitespace-nowrap text-primary underline-offset-4 hover:underline"
                  >
                    {t('pemerintah.programs.checklistLink')}
                  </Link>
                ),
              },
            }))}
          />
        </Card>

        <Card title={t('pemerintah.programs.account.title')} description={t('pemerintah.programs.account.lead')}>
          {programs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pemerintah.programs.account.proposeFirst')}</p>
          ) : (
            <OneTimeLinkForm
              action={createCampusAdmin}
              submitLabel={t('pemerintah.programs.account.submit')}
              pendingLabel={t('pemerintah.programs.account.pending')}
              name="admin-kampus"
            >
              <Field label={t('pemerintah.programs.account.program')} htmlFor="onboard-program">
                <Select id="onboard-program" name="program" required>
                  {programs
                    .filter(p => p.chain !== 'dibekukan')
                    .map(p => (
                      <option key={p.code} value={p.code}>
                        {t('pemerintah.programs.account.option', { code: p.code, state: chainLabel(p.chain).toLocaleLowerCase() })}
                      </option>
                    ))}
                </Select>
              </Field>
              <Field label={t('pemerintah.programs.account.name')} htmlFor="onboard-name">
                <Input id="onboard-name" name="name" required minLength={2} maxLength={100} autoComplete="off" />
              </Field>
              <Field
                label={t('pemerintah.programs.account.login')}
                htmlFor="onboard-login"
                hint={t('pemerintah.programs.account.loginHint')}
              >
                <Input
                  id="onboard-login"
                  name="login"
                  required
                  minLength={3}
                  maxLength={40}
                  pattern="[a-z0-9][a-z0-9._\-]{2,39}"
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
            </OneTimeLinkForm>
          )}
        </Card>
      </div>
    </>
  )
}
