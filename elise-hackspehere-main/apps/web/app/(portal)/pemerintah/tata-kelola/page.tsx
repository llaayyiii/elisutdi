import { type ProposalWithReason, TEMPLATE_IDS, TEMPLATES } from '@elise/chain'
import Link from 'next/link'
import { ActionForm } from '@/components/action-form'
import { Banner, Card, Notice, PageHeader } from '@/components/elise'
import { AuthorityOverview, PauseHistory, ProposalList } from '@/components/governance'
import { Badge } from '@/components/ui/badge'
import { Field, Textarea } from '@/components/ui/input'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { governanceView } from '@/lib/governance'
import { getI18n, getT, type PlainKey } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { explainAction, pauseAction, proposeAction, stepAction } from './actions'
import { ProposalForm } from './proposal-form'

export async function generateMetadata() {
  return { title: (await getT())('pemerintah.governance.metaTitle') }
}

const STEP_BUTTONS: Record<string, { step: string; label: PlainKey; variant?: 'outline' | 'destructive' }[]> = {
  PENDING: [
    { step: 'approve', label: 'pemerintah.governance.step.approve' },
    { step: 'cancel', label: 'pemerintah.governance.step.cancel', variant: 'destructive' },
  ],
  QUEUED: [
    { step: 'revoke-approval', label: 'pemerintah.governance.step.hold', variant: 'outline' },
    { step: 'cancel', label: 'pemerintah.governance.step.cancel', variant: 'destructive' },
  ],
  READY: [
    { step: 'execute', label: 'pemerintah.governance.step.execute' },
    { step: 'revoke-approval', label: 'pemerintah.governance.step.holdShort', variant: 'outline' },
    { step: 'cancel', label: 'pemerintah.governance.step.cancel', variant: 'destructive' },
  ],
}

async function Steps({ p, explained }: { p: ProposalWithReason; explained: boolean }) {
  const t = await getT()
  return (
    <div className="flex flex-wrap gap-2">
      {!explained && (
        <ActionForm
          action={explainAction}
          submitLabel={t('pemerintah.governance.explain.submit')}
          pendingLabel={t('pemerintah.governance.explain.pending')}
          variant="outline"
          size="sm"
          name={`explain-${p.id}`}
        >
          <input type="hidden" name="id" value={p.id} />
        </ActionForm>
      )}
      {(STEP_BUTTONS[p.state] ?? []).map(b => (
        <ActionForm
          key={b.step}
          action={stepAction}
          submitLabel={t(b.label)}
          pendingLabel={t('pemerintah.governance.step.pending')}
          variant={b.variant}
          size="sm"
          name={`${b.step}-${p.id}`}
        >
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="step" value={b.step} />
        </ActionForm>
      ))}
    </div>
  )
}

export default async function GovernancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser('/pemerintah/tata-kelola')
  const { t, f } = await getI18n()
  const templat = (await searchParams).templat
  const actor = can(user, 'governance.act')
  const view = await governanceView()
  const open = view.ok ? view.report.proposals.filter(p => p.state === 'PENDING' || p.state === 'QUEUED' || p.state === 'READY') : []

  return (
    <>
      <PageHeader
        label={t('pemerintah.governance.label')}
        title={t('pemerintah.governance.title')}
        actions={
          <>
            {!actor && <Badge tone="outline">{t('pemerintah.governance.readOnly')}</Badge>}
            <Link href="/transparansi" className="text-sm text-primary underline-offset-4 hover:underline">
              {t('pemerintah.governance.publicPage')}
            </Link>
          </>
        }
      >
        {t('pemerintah.governance.lead')}
      </PageHeader>
      {!actor && (
        <Banner tone="info" data-readonly>
          {t('pemerintah.governance.readOnlyBanner')}
        </Banner>
      )}
      {!view.ok ? (
        <Notice>{view.error}</Notice>
      ) : (
        <>
          {view.registryError && <Banner tone="warn">{view.registryError}</Banner>}
          {actor && (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Card title={t('pemerintah.governance.new.title')} description={t('pemerintah.governance.new.lead')}>
                <ProposalForm
                  action={proposeAction}
                  templates={TEMPLATE_IDS.map(id => ({
                    id,
                    fields: TEMPLATES[id].fields,
                    title: t(`pemerintah.governance.template.${id}.title`),
                    description: t(`pemerintah.governance.template.${id}.description`),
                  }))}
                  programs={view.report.authority.programs
                    .filter(p => p.program)
                    .map(p => ({
                      code: p.program as string,
                      name: p.suspended
                        ? t('pemerintah.governance.suspended', { name: programName(p.program as string) })
                        : programName(p.program as string),
                    }))}
                  delay={f.duration(view.delay)}
                  initial={typeof templat === 'string' ? templat : undefined}
                />
              </Card>
              <Card
                title={t('pemerintah.governance.pause.title')}
                description={t('pemerintah.governance.pause.lead', { window: f.duration(view.report.authority.pause.pauseWindow) })}
              >
                <ActionForm
                  action={pauseAction}
                  submitLabel={t('pemerintah.governance.pause.submit')}
                  pendingLabel={t('pemerintah.governance.pause.pending')}
                  variant="destructive"
                  name="jeda"
                >
                  <Field label={t('pemerintah.governance.reasonLabel')} htmlFor="pause-reason">
                    <Textarea id="pause-reason" name="reason" required minLength={10} maxLength={2000} />
                  </Field>
                </ActionForm>
              </Card>
            </div>
          )}
          <Card
            title={t('pemerintah.governance.list.title')}
            description={open.length ? t('pemerintah.governance.list.open', { count: open.length }) : t('pemerintah.governance.list.none')}
          >
            <ProposalList
              report={view.report}
              explanations={view.explanations}
              actions={actor ? p => <Steps p={p} explained={!!view.explanations[p.id]} /> : undefined}
            />
          </Card>
          <AuthorityOverview report={view.report} />
          <Card title={t('pemerintah.governance.pauseHistory')}>
            <PauseHistory report={view.report} />
          </Card>
        </>
      )}
    </>
  )
}
