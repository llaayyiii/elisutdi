import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Table = ({ className, ...p }: ComponentProps<'table'>) => (
  <div data-slot="table-container" className="relative w-full overflow-x-auto">
    <table data-slot="table" className={cn('w-full caption-bottom text-sm', className)} {...p} />
  </div>
)
export const TableHeader = ({ className, ...p }: ComponentProps<'thead'>) => (
  <thead data-slot="table-header" className={cn('[&_tr]:border-b', className)} {...p} />
)
export const TableBody = ({ className, ...p }: ComponentProps<'tbody'>) => (
  <tbody data-slot="table-body" className={cn('[&_tr:last-child]:border-0', className)} {...p} />
)
export const TableRow = ({ className, ...p }: ComponentProps<'tr'>) => (
  <tr data-slot="table-row" className={cn('border-b transition-colors hover:bg-muted/50', className)} {...p} />
)
export const TableHead = ({ className, ...p }: ComponentProps<'th'>) => (
  <th
    data-slot="table-head"
    className={cn(
      'h-10 px-3 text-left align-middle font-mono text-[11px] font-normal tracking-wider whitespace-nowrap text-muted-foreground uppercase',
      className,
    )}
    {...p}
  />
)
export const TableCell = ({ className, ...p }: ComponentProps<'td'>) => (
  <td data-slot="table-cell" className={cn('px-3 py-2.5 align-middle', className)} {...p} />
)
