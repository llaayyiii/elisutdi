'use client'
import { SparklesIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { DocCheckState } from '@/lib/action-state'
import { useT } from '@/lib/i18n/client'

export const CHECK_TONE = { cocok: 'ok', tidak_cocok: 'bad', tidak_terbaca: 'warn', tidak_tersedia: 'outline' } as const
/** Catalog key of each check result's label. */
export const CHECK_LABEL = {
  cocok: 'documents.check.result.cocok',
  tidak_cocok: 'documents.check.result.tidak_cocok',
  tidak_terbaca: 'documents.check.result.tidak_terbaca',
  tidak_tersedia: 'documents.check.result.tidak_tersedia',
} as const

/** Badge for a stored check: "No match: GPA". */
export function DocumentCheckBadge({ result, fields }: { result: DocCheckState['result']; fields?: string[] }) {
  const t = useT()
  return (
    <Badge tone={CHECK_TONE[result]} data-doc-check={result} title={t('documents.check.badgeTitle')}>
      {t(CHECK_LABEL[result])}
      {result === 'tidak_cocok' && fields?.length ? `: ${fields.join(', ')}` : ''}
    </Badge>
  )
}

/** What the document check found, before anything is recorded. AI advises; the admin decides. */
export function DocumentCheckPanel({ check }: { check: DocCheckState }) {
  const t = useT()
  return (
    <div className="grid gap-2 rounded-lg border px-3.5 py-3 text-sm" data-doc-check-panel={check.result}>
      <p className="flex flex-wrap items-center gap-2">
        <SparklesIcon className="size-4 text-muted-foreground" />
        <span className="font-medium">{t('documents.check.title')}</span>
        <DocumentCheckBadge result={check.result} fields={[...new Set(check.findings.map(f => f.field))]} />
      </p>
      {check.findings.length > 0 && (
        <ul className="grid gap-1 text-xs">
          {check.findings.map(f => (
            <li key={`${f.field}-${f.document}`} data-finding={f.field}>
              <span className="font-medium">{f.field}</span>:{' '}
              {t('documents.check.finding', { document: f.document, submitted: f.submitted })}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {check.note} {t('documents.check.disclaimer')}
      </p>
    </div>
  )
}

/** Under an upload field: whether the document check will run before the file is recorded. */
export function DocumentCheckHint({ status, what }: { status: { configured: boolean; offReason: string | null } | null; what: string }) {
  const t = useT()
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-ai-check={status?.configured ? 'aktif' : 'mati'}>
      <SparklesIcon className="mt-0.5 size-3.5 shrink-0" />
      {status?.configured ? t('documents.check.hint.on', { what }) : t('documents.check.hint.off')}
    </p>
  )
}
