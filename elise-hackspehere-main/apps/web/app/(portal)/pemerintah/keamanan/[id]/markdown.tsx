'use client'
// Minimal, dependency-free Markdown renderer for scan reports (headings, lists,
// code fences, tables, quotes, inline code/bold/links). Output is plain React text,
// never raw HTML, so engine output can't inject markup.
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { useI18n } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'
import { CodeBlock, type Tone } from './ui'

const SEV_TAG = {
  CRITICAL: { key: 'pemerintah.scan.severity.critical', tone: 'bad' },
  HIGH: { key: 'pemerintah.scan.severity.high', tone: 'bad' },
  MEDIUM: { key: 'pemerintah.scan.severity.medium', tone: 'warn' },
  LOW: { key: 'pemerintah.scan.severity.low', tone: 'info' },
  INFO: { key: 'pemerintah.scan.severity.info', tone: 'outline' },
} as const satisfies Record<string, { key: string; tone: Tone }>

export function Markdown({ text, className, compact = false }: { text: string; className?: string; compact?: boolean }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: ReactNode[] = []
  let ul: string[] = []
  let ol: string[] = []
  let quote: string[] = []
  let table: string[] = []
  let code: string[] | null = null
  const body = compact ? 'text-[13px]' : 'text-[14px]'
  const key = (p: string) => `${p}${out.length}`
  const keyed = (arr: string[]) => arr.map((text, n) => ({ k: `${out.length}.${n}`, text }))

  const flush = () => {
    if (ul.length) {
      out.push(
        <ul key={key('u')} className={cn('my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground', body)}>
          {keyed(ul).map(li => (
            <li key={li.k} className="pl-1 leading-relaxed">
              {inline(li.text)}
            </li>
          ))}
        </ul>,
      )
      ul = []
    }
    if (ol.length) {
      out.push(
        <ol key={key('o')} className={cn('my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground', body)}>
          {keyed(ol).map(li => (
            <li key={li.k} className="pl-1 leading-relaxed">
              {inline(li.text)}
            </li>
          ))}
        </ol>,
      )
      ol = []
    }
    if (quote.length) {
      out.push(
        <blockquote key={key('q')} className={cn('my-3 border-l-2 pl-4 text-muted-foreground', body)}>
          {keyed(quote).map(q => (
            <p key={q.k} className="leading-relaxed">
              {inline(q.text)}
            </p>
          ))}
        </blockquote>,
      )
      quote = []
    }
    if (table.length) {
      const rows = table
        .filter(r => !/^\s*\|?\s*:?-{2,}/.test(r))
        .map(r =>
          r
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map(c => c.trim()),
        )
      const [head, ...rest] = rows
      out.push(
        <div key={key('t')} className="my-4 overflow-x-auto rounded-lg border">
          <table className="w-full text-[13px]">
            <thead className="bg-muted/60">
              <tr>
                {keyed(head ?? []).map(h => (
                  <th key={h.k} className="px-3 py-2 text-left font-medium">
                    {inline(h.text)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rest
                .map((r, ri) => ({ k: `r${ri}`, cells: keyed(r) }))
                .map(r => (
                  <tr key={r.k} className="border-t">
                    {r.cells.map(c => (
                      <td key={c.k} className="px-3 py-2 align-top break-words">
                        {inline(c.text)}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>,
      )
      table = []
    }
  }

  for (const raw of lines) {
    if (raw.trimStart().startsWith('```')) {
      if (code) {
        out.push(
          <CodeBlock key={key('c')} className="my-3">
            {code.join('\n')}
          </CodeBlock>,
        )
        code = null
      } else {
        flush()
        code = []
      }
      continue
    }
    if (code) {
      code.push(raw)
      continue
    }
    const line = raw.trimEnd()
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (ul.length || ol.length || quote.length) flush()
      table.push(line)
      continue
    }
    if (table.length) flush()
    if (/^#{1,6}\s/.test(line)) {
      flush()
      const level = line.match(/^#+/)?.[0].length ?? 1
      const txt = line.replace(/^#+\s/, '')
      out.push(<Heading key={key('h')} level={level} text={txt} compact={compact} />)
    } else if (/^\s*\d+\.\s+/.test(line)) {
      if (ul.length) flush()
      ol.push(line.replace(/^\s*\d+\.\s+/, ''))
    } else if (/^\s*[-*]\s+/.test(line)) {
      if (ol.length) flush()
      ul.push(line.replace(/^\s*[-*]\s+/, ''))
    } else if (/^\s*>\s?/.test(line)) {
      quote.push(line.replace(/^\s*>\s?/, ''))
    } else if (/^---+$/.test(line.trim())) {
      flush()
      out.push(<hr key={key('r')} className="my-6 border-border" />)
    } else if (line.trim() === '') {
      flush()
    } else {
      flush()
      out.push(
        <p key={key('p')} className={cn('my-3 leading-relaxed text-foreground/85', body)}>
          {inline(line)}
        </p>,
      )
    }
  }
  flush()
  if (code)
    out.push(
      <CodeBlock key="cend" className="my-3">
        {code.join('\n')}
      </CodeBlock>,
    )
  return <div className={cn('min-w-0 break-words [&>:first-child]:mt-0 [&>:last-child]:mb-0', className)}>{out}</div>
}

function Heading({ level, text, compact }: { level: number; text: string; compact: boolean }) {
  const { t } = useI18n()
  // "[HIGH] IDOR …" → severity badge + title.
  const m = text.match(/^(\d+\.\s*)?\[(CRITICAL|HIGH|MEDIUM|LOW|INFO)\]\s*(.*)$/i)
  const tag = m ? SEV_TAG[m[2].toUpperCase() as keyof typeof SEV_TAG] : null
  const content =
    m && tag ? (
      <span className="flex flex-wrap items-center gap-2">
        <Badge tone={tag.tone}>{t(tag.key)}</Badge>
        <span>
          {m[1] ?? ''}
          {inline(m[3])}
        </span>
      </span>
    ) : (
      inline(text)
    )
  if (level <= 1) return <h2 className={cn('mt-8 mb-3 font-semibold tracking-tight', compact ? 'text-base' : 'text-xl')}>{content}</h2>
  if (level === 2) return <h3 className={cn('mt-8 mb-2 border-b pb-2 font-semibold', compact ? 'text-[14px]' : 'text-base')}>{content}</h3>
  return <h4 className={cn('mt-6 mb-2 font-semibold', compact ? 'text-[13px]' : 'text-[15px]')}>{content}</h4>
}

function inline(s: string): ReactNode {
  const parts = s
    .split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g)
    .filter(Boolean)
    .map((text, n) => ({ k: `${n}`, text }))
  return parts.map(({ k: i, text: p }) => {
    if (p.startsWith('**') && p.endsWith('**'))
      return (
        <strong key={i} className="font-semibold text-foreground">
          {p.slice(2, -2)}
        </strong>
      )
    if (p.startsWith('`') && p.endsWith('`'))
      return (
        <code key={i} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.9em] break-all">
          {p.slice(1, -1)}
        </code>
      )
    const link = p.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
    if (link && /^https?:\/\//.test(link[2]))
      return (
        <a key={i} href={link[2]} className="text-info-foreground underline underline-offset-2" target="_blank" rel="noreferrer">
          {link[1]}
        </a>
      )
    return <span key={i}>{p}</span>
  })
}
