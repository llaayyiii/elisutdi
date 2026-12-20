'use client'
// A wallet address or DID on one line: middle ellipsis (the full value in the tooltip) and a copy button, so long
// addresses never wrap mid-string in a table cell or a card.
import { CheckIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { useT } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

export const middle = (value: string, head = 8, tail = 6) =>
  value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value

export function Address({
  value,
  head = 8,
  tail = 6,
  className,
  ...data
}: { value: string; head?: number; tail?: number; className?: string } & { [k: `data-${string}`]: string | undefined }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1 whitespace-nowrap', className)} {...data}>
      <code className="font-mono text-xs" title={value}>
        {middle(value, head, tail)}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? t('common.address.copied') : t('common.address.copy')}
        title={copied ? t('common.action.copied') : t('common.address.copy')}
        className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
      </button>
    </span>
  )
}
