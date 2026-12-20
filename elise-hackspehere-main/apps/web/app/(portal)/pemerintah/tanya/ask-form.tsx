'use client'
import { SearchIcon, ShieldCheckIcon, SparklesIcon } from 'lucide-react'
import { useActionState, useState } from 'react'
import { Notice } from '@/components/elise'
import { SubmitButton } from '@/components/submit-button'
import { Badge } from '@/components/ui/badge'
import { Field, Select, Textarea } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useI18n } from '@/lib/i18n/client'
import { askData, type DataState } from './actions'

type Option = { value: string; label: string }

export function AskData({
  queries,
  programs,
  semesters,
  feeTypes,
  examples,
  configured,
}: {
  queries: { id: string; label: string }[]
  programs: Option[]
  semesters: Option[]
  feeTypes: string[]
  examples: string[]
  configured: boolean
}) {
  const { t, f } = useI18n()
  const fmt = (v: string | number, numeric?: boolean) => (numeric && typeof v === 'number' ? f.number(v) : String(v))
  const [state, action] = useActionState<DataState, FormData>(askData, null)
  const [text, setText] = useState('')
  const a = state?.answer
  return (
    <div className="grid gap-6">
      <form action={action} className="grid gap-2" data-form="tanya-data">
        <Textarea
          name="question"
          value={text}
          onChange={e => setText(e.target.value)}
          rows={2}
          maxLength={500}
          placeholder={configured ? t('pemerintah.ask.placeholder') : t('pemerintah.ask.placeholderOff')}
          disabled={!configured}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {examples.map(q => (
              <button
                key={q}
                type="button"
                className="rounded-full border px-3 py-1 text-xs hover:bg-accent"
                onClick={() => setText(q)}
                disabled={!configured}
              >
                {q}
              </button>
            ))}
          </div>
          <SubmitButton pendingLabel={t('pemerintah.ask.pending')} disabled={!configured}>
            <SparklesIcon /> {t('pemerintah.ask.submit')}
          </SubmitButton>
        </div>
      </form>
      <details className="rounded-lg border px-3.5 py-3" open={!configured}>
        <summary className="cursor-pointer text-sm font-medium">{t('pemerintah.ask.manual.toggle')}</summary>
        <form action={action} className="mt-3 grid gap-3 sm:grid-cols-2" data-form="tanya-manual">
          <input type="hidden" name="mode" value="manual" />
          <Field label={t('pemerintah.ask.manual.query')} htmlFor="query">
            <Select id="query" name="query" required defaultValue={queries[0]?.id}>
              {queries.map(q => (
                <option key={q.id} value={q.id}>
                  {q.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('pemerintah.ask.manual.program')} htmlFor="program">
            <Select id="program" name="program" defaultValue="">
              <option value="">{t('pemerintah.ask.manual.allPrograms')}</option>
              {programs.map(p => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('pemerintah.ask.manual.semester')} htmlFor="semester">
            <Select id="semester" name="semester" defaultValue="">
              <option value="">{t('pemerintah.ask.manual.allSemesters')}</option>
              {semesters.map(s => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('pemerintah.ask.manual.feeType')} htmlFor="feeType">
            <Select id="feeType" name="feeType" defaultValue="">
              <option value="">{t('pemerintah.ask.manual.allFeeTypes')}</option>
              {feeTypes.map(fee => (
                <option key={fee} value={fee}>
                  {fee}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <SubmitButton pendingLabel={t('pemerintah.ask.pending')} variant="outline">
              <SearchIcon /> {t('pemerintah.ask.manual.submit')}
            </SubmitButton>
          </div>
        </form>
      </details>

      {state?.error && <Notice>{state.error}</Notice>}
      {a && (
        <div className="grid gap-4" data-tanya-result>
          {a.planText && (
            <p className="flex flex-wrap items-center gap-2 text-sm" data-plan={a.plan?.query ?? ''}>
              <span className="text-muted-foreground">{t('pemerintah.ask.result.plan')}</span>
              <span className="font-medium">{a.planText}</span>
              <Badge tone="outline">{a.planOrigin === 'ai' ? t('pemerintah.ask.result.byAi') : t('pemerintah.ask.result.byHand')}</Badge>
            </p>
          )}
          <div className="grid gap-1 rounded-lg bg-secondary/60 px-3.5 py-3 text-sm" data-summary-origin={a.summaryOrigin}>
            <p className="break-words" data-summary>
              {a.summary}
            </p>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <ShieldCheckIcon className="size-3.5" />
              {a.summaryOrigin === 'ai' ? t('pemerintah.ask.result.aiSummary') : t('pemerintah.ask.result.templateSummary')}
            </p>
          </div>
          {a.table && (
            <Table data-table="tanya-hasil">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {a.table.columns.map(c => (
                    <TableHead key={c.key} className={c.numeric ? 'text-right' : ''}>
                      {c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.table.rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={a.table.columns.length} className="text-muted-foreground">
                      {t('pemerintah.ask.result.noRows')}
                    </TableCell>
                  </TableRow>
                ) : (
                  a.table.rows.map((r, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; the table is rebuilt per answer
                    <TableRow key={i} data-row={i}>
                      {a.table!.columns.map(c => (
                        <TableCell key={c.key} className={c.numeric ? 'text-right tabular-nums' : ''}>
                          {fmt(r[c.key] ?? '-', c.numeric)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
          {state.gaps.length > 0 && (
            <p className="text-xs text-muted-foreground">{t('pemerintah.ask.result.gaps', { gaps: state.gaps.join(' · ') })}</p>
          )}
        </div>
      )}
    </div>
  )
}
