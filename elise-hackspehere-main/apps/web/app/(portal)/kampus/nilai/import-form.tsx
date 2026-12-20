'use client'
import { CheckCircle2Icon, DownloadIcon, XCircleIcon } from 'lucide-react'
import { useActionState, useEffect, useRef } from 'react'
import { DataTable } from '@/components/data-table'
import { FileInput } from '@/components/file-input'
import { SubmitButton } from '@/components/submit-button'
import { Badge } from '@/components/ui/badge'
import { Field } from '@/components/ui/input'
import type { PreviewRow } from '@/lib/grade-import'
import { useI18n } from '@/lib/i18n/client'
import type { T } from '@/lib/i18n/messages'
import { cn } from '@/lib/utils'
import type { ImportState } from './actions'

const ACTION_KEY = {
  baru: 'kampus.grades.import.opt.new',
  ubah: 'kampus.grades.import.opt.changed',
  sama: 'kampus.grades.import.opt.same',
} as const

function Message({ state }: { state: ImportState }) {
  if (!state) return null
  return (
    <p
      role={state.ok ? 'status' : 'alert'}
      data-result={state.ok ? 'ok' : 'error'}
      className={cn(
        'flex items-start gap-2.5 rounded-lg px-3.5 py-2.5 text-sm',
        state.ok ? 'bg-ok text-ok-foreground' : 'bg-bad text-bad-foreground',
      )}
    >
      {state.ok ? <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" /> : <XCircleIcon className="mt-0.5 size-4 shrink-0" />}
      <span className="break-words">{state.message}</span>
    </p>
  )
}

/** One checked row: what the file says (shown as text, never as a formula) and what would happen, or why it can't. */
function rowOf(r: PreviewRow, t: T) {
  const outcome = r.errors.length ? 'ditolak' : (r.action ?? 'ditolak')
  return {
    id: String(r.line),
    search: `${r.cells.nim} ${r.name ?? ''} ${r.cells.kode_mk} ${r.cells.nama_mk} ${r.errors.join(' ')}`,
    sort: { line: r.line },
    facets: { hasil: outcome },
    cells: {
      line: <span className="font-mono text-xs">{r.line}</span>,
      student: (
        <div className="min-w-32">
          <div className="font-mono text-xs">{r.cells.nim || '-'}</div>
          {r.name && <div className="text-xs text-muted-foreground">{r.name}</div>}
        </div>
      ),
      course: (
        <span className="whitespace-nowrap">
          <span className="font-mono text-xs text-muted-foreground">{r.cells.kode_mk}</span> {r.cells.nama_mk}
        </span>
      ),
      credits: <span className="tabular-nums">{r.cells.sks}</span>,
      grade: (
        <span className="whitespace-nowrap tabular-nums">
          {r.before && r.action === 'ubah' && (
            <span className="text-muted-foreground line-through">
              {r.before.letter} {r.before.score}
            </span>
          )}{' '}
          <span className="font-medium">{r.cells.nilai_huruf}</span> {r.cells.skor}
        </span>
      ),
      semester: <span className="font-mono text-xs">{r.cells.semester}</span>,
      result: r.errors.length ? (
        <ul className="grid max-w-80 gap-1 text-xs text-bad-foreground" data-errors={r.errors.length}>
          {r.errors.map(e => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : (
        <div className="grid gap-1">
          <Badge tone={r.action === 'sama' ? 'outline' : r.action === 'ubah' ? 'warn' : 'info'} data-action={r.action}>
            {r.action ? t(ACTION_KEY[r.action]) : '-'}
          </Badge>
          {r.revision && <span className="text-xs text-muted-foreground">{t('kampus.grades.import.revisionRow')}</span>}
        </div>
      ),
    },
  }
}

/** Upload → every row checked and shown → confirm. The confirmation sends the checked text back unchanged. */
export function GradeImport({
  preview,
  commit,
}: {
  preview: (prev: ImportState, form: FormData) => Promise<ImportState>
  commit: (prev: ImportState, form: FormData) => Promise<ImportState>
}) {
  const { t } = useI18n()
  const [checked, check, checking] = useActionState(preview, null)
  const [saved, save, saving] = useActionState(commit, null)
  const form = useRef<HTMLFormElement>(null)
  // a new check replaces an old result; a saved import clears the picked file
  useEffect(() => {
    if (saved?.ok) form.current?.reset()
  }, [saved])
  const p = checked?.preview
  // once this exact file is saved, its preview and the save button go away
  const committed = !!saved?.ok && saved.result?.digest === p?.digest
  const showSaved = saved && (!checked || saved.result?.digest === p?.digest || !saved.ok)
  return (
    <div className="grid gap-4" data-import>
      <form ref={form} action={check} className="grid gap-3" data-form="impor-periksa">
        <Field label={t('kampus.grades.import.file')} htmlFor="import-file" hint={t('kampus.grades.import.fileHint')}>
          <FileInput id="import-file" name="file" required accept=".csv,text/csv" />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton pendingLabel={t('kampus.grades.import.checking')} busy={checking} variant="outline">
            {t('kampus.grades.import.check')}
          </SubmitButton>
          <a
            href="/kampus/nilai/templat"
            className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline [&_svg]:size-4"
            download
          >
            <DownloadIcon aria-hidden />
            {t('kampus.grades.import.template')}
          </a>
        </div>
        <Message state={checked} />
      </form>

      {p && p.rows.length > 0 && !committed && (
        <div className="grid gap-3" data-preview data-ready={p.ready ? 'ya' : 'tidak'}>
          <p className="text-sm text-muted-foreground" data-summary>
            {t('kampus.grades.import.summary', {
              file: checked?.fileName ?? '',
              rows: p.summary.rows,
              invalid: p.summary.invalid,
              new: p.summary.baru,
              changed: p.summary.ubah,
              same: p.summary.sama,
            })}
          </p>
          <div className="-mx-(--card-spacing) border-y">
            <DataTable
              name="impor"
              placeholder={t('kampus.grades.import.search')}
              pageSize={20}
              initialSort={{ key: 'line', dir: 'asc' }}
              facets={[
                {
                  key: 'hasil',
                  label: t('kampus.grades.import.facet.result'),
                  options: [
                    { value: 'ditolak', label: t('kampus.grades.import.opt.rejected') },
                    { value: 'baru', label: t('kampus.grades.import.opt.new') },
                    { value: 'ubah', label: t('kampus.grades.import.opt.changed') },
                    { value: 'sama', label: t('kampus.grades.import.opt.same') },
                  ],
                },
              ]}
              columns={[
                { key: 'line', label: t('kampus.grades.import.col.line'), sortable: true },
                { key: 'student', label: t('kampus.grades.import.col.student') },
                { key: 'course', label: t('kampus.grades.import.col.course') },
                { key: 'credits', label: t('kampus.grades.import.col.credits'), align: 'right' },
                { key: 'grade', label: t('kampus.grades.import.col.grade') },
                { key: 'semester', label: t('kampus.grades.import.col.semester') },
                { key: 'result', label: t('kampus.grades.import.col.result') },
              ]}
              rows={p.rows.map(r => rowOf(r, t))}
            />
          </div>
          {p.ready && checked?.csv && (
            <form action={save} className="grid gap-3" data-form="impor-simpan">
              <input type="hidden" name="csv" value={checked.csv} />
              <input type="hidden" name="digest" value={p.digest} />
              {p.revisionSemesters.length > 0 && (
                <p className="rounded-lg bg-warn px-3.5 py-2.5 text-sm text-warn-foreground">{t('kampus.grades.import.revisionWarning')}</p>
              )}
              <div>
                <SubmitButton pendingLabel={t('kampus.grades.import.saving')} busy={saving}>
                  {t('kampus.grades.import.save', { count: p.summary.baru + p.summary.ubah })}
                </SubmitButton>
              </div>
            </form>
          )}
        </div>
      )}
      {showSaved && (
        <div data-import-result>
          <Message state={saved} />
        </div>
      )}
    </div>
  )
}
