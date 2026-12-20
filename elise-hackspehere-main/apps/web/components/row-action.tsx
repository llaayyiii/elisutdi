// A row action that opens a small form inside a table cell (respond, resolve, revoke): a real button with a chevron,
// never a truncated-looking "Revoke…" link, and no wrapping, so the label always fits the action column.
import { ChevronDownIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function RowAction({
  label,
  destructive = false,
  children,
  ...data
}: { label: string; destructive?: boolean; children: ReactNode } & { [k: `data-${string}`]: string | undefined }) {
  return (
    <details className="group w-max max-w-80 text-left" {...data}>
      <summary
        className={cn(
          buttonVariants({ variant: 'outline', size: 'sm' }),
          'ml-auto w-max list-none whitespace-nowrap [&::-webkit-details-marker]:hidden',
          destructive && 'text-destructive hover:text-destructive',
        )}
      >
        {label}
        <ChevronDownIcon className="transition-transform group-open:rotate-180" />
      </summary>
      {children}
    </details>
  )
}
