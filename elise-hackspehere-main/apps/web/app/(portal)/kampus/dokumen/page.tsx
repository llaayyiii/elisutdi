import { BanIcon, ExternalLinkIcon, FileCheck2Icon, FolderLockIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { ActionForm } from '@/components/action-form'
import { DataTable } from '@/components/data-table'
import { DocumentCheckBadge } from '@/components/document-check'
import { Card, Empty, Notice, PageHeader, Stat } from '@/components/elise'
import { FileInput } from '@/components/file-input'
import { RowAction } from '@/components/row-action'
import { Badge } from '@/components/ui/badge'
import { Field, Input, Select, Textarea } from '@/components/ui/input'
import { aiApi } from '@/lib/ai'
import { requireUser } from '@/lib/auth'
import { programName } from '@/lib/config'
import { ARCHIVE_KINDS, type CampusDocument, documentsApi, verifierDocumentUrl } from '@/lib/documents'
import { type Format, getI18n, rich, type T } from '@/lib/i18n'
import { can } from '@/lib/permissions'
import { revokeDocument, uploadDocument } from './actions'
import { kindLabel } from './kinds'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getI18n()).t('kampus.documents.metaTitle') }
}

const CHAIN_TONE: Record<CampusDocument['onChain'], 'ok' | 'bad' | 'warn' | 'outline'> = {
  RECORDED: 'ok',
  REVOKED: 'bad',
  NONE: 'warn',
  UNKNOWN: 'outline',
}

/** What the document supports, in words. */
function purpose(d: CampusDocument, t: T, f: Format) {
  if (d.kind === 1 && d.semester)
    return d.reportId
      ? t('kampus.documents.purpose.revisionReport', { semester: f.semester(d.semester), id: d.reportId })
      : t('kampus.documents.purpose.revision', { semester: f.semester(d.semester) })
  if (d.kind === 2 && d.semester) return t('kampus.documents.purpose.yudisium', { nim: d.nim ?? '', semester: f.semester(d.semester) })
  return d.note || t('kampus.documents.purpose.archive')
}

/** 2048 → "2 KB", 1.5 MB → "1.5 MB" / "1,5 MB". */
const sizeText = (n: number, f: Format) =>
  n < 1024
    ? `${f.number(n)} B`
    : n < 1024 * 1024
      ? `${f.number(Math.round(n / 1024))} KB`
      : `${f.decimal(n / 1024 / 1024).replace(/0$/, '')} MB`

export default async function DocumentsPage() {
  const user = await requireUser('/kampus/dokumen')
  const { t, f } = await getI18n()
  const [res, checks] = await Promise.all([documentsApi(user).list(), aiApi(user).checks()])
  // the latest document check of each file (kept with its SHA-256 by the AI service)
  const checkOf = new Map((checks.ok ? [...checks.data].reverse() : []).map(c => [c.sha256.toLowerCase(), c]))
  const admin = can(user, 'documents.manage')
  const verifier = verifierDocumentUrl()
  const list = res.ok ? res.data : []
  const count = (s: CampusDocument['onChain']) => list.filter(d => d.onChain === s).length
  const evidence = list.filter(d => d.kind === 1 || d.kind === 2).length

  return (
    <>
      <PageHeader
        label={programName(user.program ?? '')}
        title={t('kampus.documents.title')}
        actions={
          <a
            href={verifier}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm hover:bg-accent"
          >
            {t('kampus.documents.verifierLink')} <ExternalLinkIcon className="size-4" />
          </a>
        }
      >
        {t('kampus.documents.lead')}
      </PageHeader>
      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
        <Stat
          label={t('kampus.documents.stat.documents')}
          icon={<FolderLockIcon />}
          value={res.ok ? list.length : '-'}
          hint={t('kampus.documents.stat.documentsHint')}
        />
        <Stat
          label={t('kampus.documents.stat.recorded')}
          icon={<FileCheck2Icon />}
          value={res.ok ? count('RECORDED') : '-'}
          hint={t('kampus.documents.stat.recordedHint')}
        />
        <Stat
          label={t('kampus.documents.stat.supporting')}
          value={res.ok ? evidence : '-'}
          hint={t('kampus.documents.stat.supportingHint')}
        />
        <Stat
          label={t('kampus.documents.stat.revoked')}
          icon={<BanIcon />}
          value={res.ok ? count('REVOKED') : '-'}
          hint={t('kampus.documents.stat.revokedHint')}
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title={t('kampus.documents.upload.title')} description={t('kampus.documents.upload.lead')}>
          {!admin ? (
            <p className="text-sm text-muted-foreground">{t('kampus.documents.upload.adminOnly')}</p>
          ) : (
            <ActionForm
              action={uploadDocument}
              submitLabel={t('kampus.documents.upload.submit')}
              pendingLabel={t('kampus.documents.upload.pending')}
              name="unggah-dokumen"
            >
              <Field label={t('kampus.documents.upload.kind')} htmlFor="doc-kind">
                <Select id="doc-kind" name="kind" required defaultValue="3">
                  {ARCHIVE_KINDS.map(k => (
                    <option key={k} value={k}>
                      {kindLabel(t, k)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('kampus.documents.upload.file')} htmlFor="doc-file" hint={t('kampus.documents.upload.fileHint')}>
                <FileInput id="doc-file" name="file" required />
              </Field>
              <Field label={t('kampus.documents.upload.note')} htmlFor="doc-note" hint={t('kampus.documents.upload.noteHint')}>
                <Textarea id="doc-note" name="note" maxLength={500} placeholder={t('kampus.documents.upload.notePlaceholder')} />
              </Field>
            </ActionForm>
          )}
        </Card>
        <Card title={t('kampus.documents.how.title')} description={t('kampus.documents.how.lead')}>
          <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted-foreground">
            <li>{t('kampus.documents.how.1')}</li>
            <li>{t('kampus.documents.how.2')}</li>
            <li>{rich(t('kampus.documents.how.3'), { b: c => <span className="font-medium text-foreground">{c}</span> })}</li>
          </ol>
        </Card>
      </div>

      <Card title={t('kampus.documents.list.title')} description={t('kampus.documents.list.lead')} flush>
        {!res.ok ? (
          <div className="px-5 pb-5">
            <Notice>{res.error}</Notice>
          </div>
        ) : list.length === 0 ? (
          <div className="px-5 pb-5">
            <Empty title={t('kampus.documents.empty.title')}>{t('kampus.documents.empty.body')}</Empty>
          </div>
        ) : (
          <DataTable
            name="dokumen"
            placeholder={t('kampus.documents.search')}
            initialSort={{ key: 'at', dir: 'desc' }}
            facets={[
              {
                key: 'kind',
                label: t('kampus.documents.facet.kind'),
                options: [1, 2, 3, 4, 5].map(k => ({ value: String(k), label: kindLabel(t, k) })),
              },
              {
                key: 'chain',
                label: t('kampus.documents.facet.status'),
                options: (['RECORDED', 'REVOKED'] as const).map(s => ({ value: s, label: t(`kampus.documents.chain.${s}`) })),
              },
            ]}
            columns={[
              { key: 'kind', label: t('kampus.documents.col.kind'), sortable: true },
              { key: 'name', label: t('kampus.documents.col.file'), sortable: true },
              { key: 'size', label: t('kampus.documents.col.size'), align: 'right', sortable: true },
              { key: 'at', label: t('kampus.documents.col.uploaded'), sortable: true },
              { key: 'chain', label: t('kampus.documents.col.network') },
              { key: 'actions', label: '', align: 'right' },
            ]}
            rows={list.map(d => ({
              id: d.sha256,
              search: `${d.name} ${d.nim ?? ''} ${d.note} ${kindLabel(t, d.kind)} ${d.sha256}`,
              sort: { kind: d.kind, name: d.name, size: d.size, at: d.createdAt },
              facets: { kind: String(d.kind), chain: d.onChain },
              cells: {
                kind: <span className="block min-w-32">{kindLabel(t, d.kind)}</span>,
                name: (
                  <div className="grid max-w-72 min-w-44 gap-0.5" data-sha={d.sha256}>
                    <a
                      href={`/kampus/dokumen/${d.sha256}`}
                      className="truncate font-medium text-primary hover:underline"
                      title={t('kampus.documents.download', { name: d.name })}
                      download
                    >
                      {d.name}
                    </a>
                    <span className="truncate text-xs text-muted-foreground" title={`SHA-256: ${d.sha256}`}>
                      {purpose(d, t, f)}
                    </span>
                  </div>
                ),
                size: <span className="whitespace-nowrap tabular-nums">{sizeText(d.size, f)}</span>,
                at: <span className="whitespace-nowrap">{f.dateTime(d.createdAt)}</span>,
                chain: (
                  <div className="grid gap-1">
                    <Badge tone={CHAIN_TONE[d.onChain]} data-chain={d.onChain}>
                      {t(`kampus.documents.chain.${d.onChain}`)}
                    </Badge>
                    {checkOf.get(d.sha256.toLowerCase()) && (
                      <span className="grid gap-0.5" data-doc-check-row={d.sha256}>
                        <DocumentCheckBadge
                          result={checkOf.get(d.sha256.toLowerCase())!.result}
                          fields={checkOf.get(d.sha256.toLowerCase())!.fields}
                        />
                        {checkOf.get(d.sha256.toLowerCase())!.proceededAt && checkOf.get(d.sha256.toLowerCase())!.result !== 'cocok' && (
                          <span className="text-xs text-muted-foreground">{t('kampus.documents.recordedAnyway')}</span>
                        )}
                      </span>
                    )}
                    {d.revoked && <span className="max-w-48 text-xs text-muted-foreground">{d.revoked.reason}</span>}
                    {d.state === 'failed' && d.error && <span className="max-w-48 text-xs text-bad-foreground">{d.error}</span>}
                  </div>
                ),
                actions: (
                  <div className="flex flex-col items-end gap-2 text-left">
                    <a
                      href={verifier}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap text-primary hover:underline"
                    >
                      {t('kampus.documents.check')} <ExternalLinkIcon className="size-3" />
                    </a>
                    {admin && d.onChain === 'RECORDED' && (
                      <RowAction label={t('kampus.documents.revoke')} destructive>
                        <ActionForm
                          action={revokeDocument}
                          submitLabel={t('kampus.documents.revoke.submit')}
                          pendingLabel={t('kampus.documents.revoke.pending')}
                          variant="destructive"
                          size="sm"
                          className="mt-2 w-64"
                          name={`cabut-dokumen-${d.sha256.slice(2, 10)}`}
                        >
                          <input type="hidden" name="sha" value={d.sha256} />
                          <Field label={t('kampus.documents.revoke.reason')} htmlFor={`doc-reason-${d.sha256}`}>
                            <Input id={`doc-reason-${d.sha256}`} name="reason" required maxLength={1000} />
                          </Field>
                        </ActionForm>
                      </RowAction>
                    )}
                  </div>
                ),
              },
            }))}
          />
        )}
      </Card>
    </>
  )
}
