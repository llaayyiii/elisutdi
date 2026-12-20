import type { Metadata } from 'next'
import { ActionForm } from '@/components/action-form'
import { Banner, Card, Empty, Notice, PageHeader } from '@/components/elise'
import { Badge } from '@/components/ui/badge'
import type { FlagReason } from '@/lib/access-log'
import { requireUser } from '@/lib/auth'
import { getI18n, getT, rich } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { verifyApi } from '@/lib/verify-api'
import { issueKeyAction, revokeKeyAction } from './actions'
import { IssueForm } from './issue-form'

const FLAG_REASON_KEY = {
  'not-applied': 'pemerintah.api.keys.flags.reason.notApplied',
  'purpose-mismatch': 'pemerintah.api.keys.flags.reason.purposeMismatch',
  other: 'pemerintah.api.keys.flags.reason.other',
} as const satisfies Record<FlagReason, string>

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('pemerintah.api.metaTitle') }
}

export default async function VerifyApiPage() {
  const user = await requireUser('/pemerintah/api')
  const { t, f } = await getI18n()
  const at = (iso: string | null) => (iso ? f.dateTime(iso) : '-')
  const manager = can(user, 'verifyapi.manage')
  const api = verifyApi(user)
  const [keys, requests] = await Promise.all([api.keys(), api.requests(30)])
  const active = keys.ok ? keys.data.filter(k => !k.revokedAt) : []
  const labelOf = (id: string) => (keys.ok ? (keys.data.find(k => k.id === id)?.label ?? id) : id)

  return (
    <>
      <PageHeader
        label={t('pemerintah.api.label')}
        title={t('pemerintah.api.title')}
        actions={!manager && <Badge tone="outline">{t('pemerintah.api.readOnly')}</Badge>}
      >
        {t('pemerintah.api.lead')}
      </PageHeader>
      {!api.configured && <Notice>{t('pemerintah.api.notConfigured')}</Notice>}
      {api.configured && !manager && <Banner tone="info">{t('pemerintah.api.viewerNote')}</Banner>}
      {api.configured && manager && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card title={t('pemerintah.api.new.title')} description={t('pemerintah.api.new.lead')}>
            <IssueForm action={issueKeyAction} />
          </Card>
          <Card title={t('pemerintah.api.howTo.title')} description={t('pemerintah.api.howTo.lead')}>
            <pre className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed" data-curl>
              {`curl -X POST ${api.url}/v1/verify \\
  -H "Authorization: Bearer ${t('pemerintah.api.howTo.keyPlaceholder')}" \\
  -H "content-type: application/json" \\
  -d '{"package": "${t('pemerintah.api.howTo.linkPlaceholder')}"}'`}
            </pre>
            <p className="mt-2 text-xs text-muted-foreground">
              {rich(t('pemerintah.api.howTo.batch'), {
                code: c => <code className="font-mono">{c}</code>,
                spec: c => <code className="font-mono">{`${api.url}/${c}`}</code>,
              })}
            </p>
          </Card>
        </div>
      )}
      {api.configured && (
        <Card
          title={t('pemerintah.api.keys.title')}
          description={keys.ok ? t('pemerintah.api.keys.count', { active: active.length, total: keys.data.length }) : undefined}
          flush={keys.ok && keys.data.length > 0}
        >
          {!keys.ok ? (
            <Notice>{keys.error}</Notice>
          ) : keys.data.length === 0 ? (
            <Empty title={t('pemerintah.api.keys.emptyTitle')}>{t('pemerintah.api.keys.empty')}</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-table="kunci">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="py-2 font-medium">{t('pemerintah.api.keys.col.holder')}</th>
                    <th className="py-2 font-medium">{t('pemerintah.api.keys.col.status')}</th>
                    <th className="py-2 text-right font-medium">{t('pemerintah.api.keys.col.requests')}</th>
                    <th className="py-2 text-right font-medium">{t('pemerintah.api.keys.col.packages')}</th>
                    <th className="py-2 text-right font-medium">{t('pemerintah.api.keys.col.limited')}</th>
                    <th className="py-2 font-medium">{t('pemerintah.api.keys.col.lastUsed')}</th>
                    <th className="py-2 font-medium" title={t('pemerintah.api.keys.flags.hint')}>
                      {t('pemerintah.api.keys.col.flags')}
                    </th>
                    {manager && <th className="py-2" />}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {keys.data.map(k => (
                    <tr key={k.id} data-key-id={k.id} data-key-label={k.label}>
                      <td className="py-2.5">
                        <div className="font-medium">{k.label}</div>
                        <div className="font-mono text-xs text-muted-foreground">
                          elise_vk_{k.id}_… · {t('pemerintah.api.keys.created', { date: at(k.createdAt) })}
                        </div>
                      </td>
                      <td className="py-2.5">
                        {k.revokedAt ? (
                          <Badge tone="bad">{t('pemerintah.api.keys.revoked', { date: at(k.revokedAt) })}</Badge>
                        ) : (
                          <Badge tone="ok">{t('pemerintah.api.keys.active')}</Badge>
                        )}
                      </td>
                      <td className="py-2.5 text-right tabular-nums" data-usage="requests">
                        {k.usage.requests}
                      </td>
                      <td className="py-2.5 text-right tabular-nums" data-usage="packages">
                        {k.usage.packages}
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{k.usage.limited}</td>
                      <td className="py-2.5 text-xs">{at(k.lastUsedAt)}</td>
                      <td className="py-2.5 text-xs" data-flags={k.flags?.count ?? 0}>
                        {k.flags?.count ? (
                          <div className="grid max-w-56 gap-1">
                            <Badge tone="warn">
                              {t('pemerintah.api.keys.flags.count', { count: k.flags.count, checks: k.checks ?? 0 })}
                            </Badge>
                            {k.flags.latest && (
                              <span className="text-foreground">
                                {t('pemerintah.api.keys.flags.latest', {
                                  date: at(k.flags.latest.at),
                                  reason: t(FLAG_REASON_KEY[k.flags.latest.reason]),
                                })}
                              </span>
                            )}
                            {k.flags.latest?.note && <span className="break-words text-muted-foreground">“{k.flags.latest.note}”</span>}
                            {k.flags.latest && (
                              <span className="font-mono text-muted-foreground">
                                {t('pemerintah.api.keys.flags.ref', { ref: k.flags.latest.ref })}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">{t('pemerintah.api.keys.flags.none')}</span>
                        )}
                      </td>
                      {manager && (
                        <td className="py-2.5 text-right">
                          {!k.revokedAt && (
                            <ActionForm
                              action={revokeKeyAction}
                              submitLabel={t('pemerintah.api.keys.revoke')}
                              pendingLabel={t('pemerintah.api.keys.revoking')}
                              variant="destructive"
                              size="sm"
                              name={`cabut-${k.id}`}
                            >
                              <input type="hidden" name="id" value={k.id} />
                            </ActionForm>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {api.configured && (
        <Card title={t('pemerintah.api.requests.title')} description={t('pemerintah.api.requests.lead')}>
          {!requests.ok ? (
            <Notice>{requests.error}</Notice>
          ) : requests.data.length === 0 ? (
            <Empty title={t('pemerintah.api.requests.empty')} />
          ) : (
            <ul className="divide-y text-sm" data-section="permintaan">
              {requests.data.map(r => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="tabular-nums text-xs text-muted-foreground">{at(r.at)}</span>
                  <span className="font-medium">{labelOf(r.keyId)}</span>
                  <Badge tone={r.status === 200 ? 'ok' : r.status === 429 ? 'warn' : 'bad'}>{r.status}</Badge>
                  <span className="text-xs">
                    {r.endpoint === 'batch' ? t('pemerintah.api.requests.batch', { count: r.packages }) : t('pemerintah.api.requests.one')}
                    {r.outcomes.length ? ` · ${r.outcomes.join(', ')}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  )
}
