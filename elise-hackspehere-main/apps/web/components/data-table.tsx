'use client'
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon, XIcon } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useI18n } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

export type Column = { key: string; label: string; align?: 'right'; sortable?: boolean; className?: string }
/** Cells arrive rendered from the server; `search`, `sort` and `facets` are the plain values the table filters on. */
export type Row = {
  id: string
  cells: Record<string, ReactNode>
  search: string
  sort?: Record<string, string | number>
  /** one value per facet, or several when the row belongs to more than one (e.g. a refunded double charge) */
  facets?: Record<string, string | string[]>
}
export type Facet = { key: string; label: string; options: { value: string; label: string }[] }

const facetHas = (v: string | string[] | undefined, want: string) => (Array.isArray(v) ? v.includes(want) : v === want)

/** Search, facet chips with honest counts, sortable columns, paging and empty states. Use inside a flush Card. */
export function DataTable({
  columns,
  rows,
  facets = [],
  name,
  placeholder: placeholderProp,
  pageSize = 10,
  empty: emptyProp,
  initialSort,
}: {
  columns: Column[]
  rows: Row[]
  facets?: Facet[]
  name?: string
  placeholder?: string
  pageSize?: number
  empty?: ReactNode
  initialSort?: { key: string; dir: 'asc' | 'desc' }
}) {
  const { t, locale } = useI18n()
  const placeholder = placeholderProp ?? t('common.table.search')
  const empty = emptyProp ?? t('common.empty')
  const [q, setQ] = useState('')
  const [active, setActive] = useState<Record<string, string>>({})
  const [sort, setSort] = useState(initialSort)
  const [page, setPage] = useState(0)
  const needle = q.trim().toLowerCase()

  const filtered = useMemo(() => {
    const out = rows.filter(
      r =>
        (!needle || r.search.toLowerCase().includes(needle)) && Object.entries(active).every(([k, v]) => !v || facetHas(r.facets?.[k], v)),
    )
    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1
      out.sort((a, b) => {
        const x = a.sort?.[sort.key] ?? ''
        const y = b.sort?.[sort.key] ?? ''
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), locale)) * dir
      })
    }
    return out
  }, [rows, needle, active, sort, locale])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const shown = filtered.slice(current * pageSize, current * pageSize + pageSize)
  const filtering = needle !== '' || Object.values(active).some(Boolean)
  const reset = () => {
    setQ('')
    setActive({})
    setPage(0)
  }
  const toggleSort = (key: string) => {
    setSort(s => (s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : undefined))
    setPage(0)
  }
  // a chip's count follows the search and the other facets, so the numbers stay honest
  const count = (facet: string, value: string) =>
    rows.filter(
      r =>
        (!needle || r.search.toLowerCase().includes(needle)) &&
        Object.entries(active).every(([k, v]) => k === facet || !v || facetHas(r.facets?.[k], v)) &&
        (!value || facetHas(r.facets?.[facet], value)),
    ).length

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 px-(--card-spacing) pb-4">
        <div className="relative w-full sm:w-80">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={e => {
              setQ(e.target.value)
              setPage(0)
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            className="rounded-full pr-8 pl-9"
          />
          {q && (
            <button
              type="button"
              aria-label={t('common.table.clearSearch')}
              onClick={() => setQ('')}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          )}
        </div>
        {facets.map(f => (
          <fieldset key={f.key} aria-label={f.label} className="flex flex-wrap items-center gap-1.5">
            <legend className="sr-only">{f.label}</legend>
            <span className="mr-0.5 text-xs text-muted-foreground" aria-hidden>
              {f.label}
            </span>
            {[{ value: '', label: t('common.word.all') }, ...f.options].map(o => {
              const on = (active[f.key] ?? '') === o.value
              return (
                <button
                  key={o.value || 'semua'}
                  type="button"
                  aria-pressed={on}
                  data-facet={f.key}
                  data-option={o.value || 'semua'}
                  onClick={() => {
                    setActive(a => ({ ...a, [f.key]: o.value }))
                    setPage(0)
                  }}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
                    on ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
                  )}
                >
                  {o.label}
                  <span
                    className={cn('rounded-full px-1.5 text-xs tabular-nums', on ? 'bg-white/20' : 'bg-muted text-muted-foreground')}
                    data-chip-count
                  >
                    {count(f.key, o.value)}
                  </span>
                </button>
              )
            })}
          </fieldset>
        ))}
      </div>

      <Table data-table={name}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map(c => {
              const dir = sort?.key === c.key ? sort.dir : undefined
              return (
                <TableHead
                  key={c.key}
                  className={cn(c.align === 'right' && 'text-right', c.className)}
                  aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}
                >
                  {c.sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className={cn(
                        'inline-flex items-center gap-1 uppercase hover:text-foreground',
                        dir && 'text-foreground',
                        c.align === 'right' && 'flex-row-reverse',
                      )}
                    >
                      {c.label}
                      {dir === 'asc' ? (
                        <ArrowUpIcon className="size-3" />
                      ) : dir === 'desc' ? (
                        <ArrowDownIcon className="size-3" />
                      ) : (
                        <ArrowUpDownIcon className="size-3 opacity-40" />
                      )}
                    </button>
                  ) : (
                    c.label
                  )}
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map(r => (
            <TableRow key={r.id} data-row={r.id}>
              {columns.map(c => (
                <TableCell key={c.key} className={cn(c.align === 'right' && 'text-right', c.className)}>
                  {r.cells[c.key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
          {!shown.length && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="py-14 text-center text-muted-foreground">
                {filtering ? (
                  <>
                    <p>{needle ? t('common.table.noMatchFor', { query: q.trim() }) : t('common.table.noMatch')}</p>
                    <Button variant="link" onClick={reset} className="mt-1">
                      {t('common.table.clearFilters')}
                    </Button>
                  </>
                ) : (
                  empty
                )}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      {filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-(--card-spacing) py-3 text-sm text-muted-foreground">
          <p className="tabular-nums">
            {t('common.table.range', { from: current * pageSize + 1, to: current * pageSize + shown.length, total: filtered.length })}
            {filtering && ` ${t('common.table.filteredFrom', { total: rows.length })}`}
          </p>
          {pages > 1 && (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.table.prevPage')}
                disabled={current === 0}
                onClick={() => setPage(current - 1)}
              >
                <ChevronLeftIcon />
              </Button>
              <span className="px-2 tabular-nums" title={t('common.table.page', { page: current + 1, pages })}>
                {current + 1} / {pages}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.table.nextPage')}
                disabled={current >= pages - 1}
                onClick={() => setPage(current + 1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
