// "Download report": a small GET form with the report's filters and two buttons, CSV and PDF. It works without
// JavaScript; the route (…/ekspor/<laporan>) checks the session and permission again and reads the data itself. The
// options from lib/reports/sources.ts `exportOptions()` are written here in the viewer's language.
import { termLabel } from '@elise/credentials/labels'
import { DownloadIcon, FileSpreadsheetIcon, FileTextIcon } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { getI18n } from '@/lib/i18n'
import type { ExportOption } from '@/lib/reports/report'
import { cn } from '@/lib/utils'

export type { ExportOption }
export type ExportFilter = { name: string; label: string; options: ExportOption[] }

export async function ExportMenu({ action, filters = [], name }: { action: string; filters?: ExportFilter[]; name: string }) {
  const { t, f, locale } = await getI18n()
  const text = (o: ExportOption) =>
    'label' in o ? o.label : 'key' in o ? t(o.key) : 'term' in o ? termLabel(o.term, locale) : f.semester(o.semester)
  return (
    <details className="group relative w-max text-left" data-export={name}>
      <summary
        className={cn(
          buttonVariants({ variant: 'outline', size: 'sm' }),
          'w-max list-none whitespace-nowrap [&::-webkit-details-marker]:hidden',
        )}
      >
        <DownloadIcon /> {t('documents.export.button')}
      </summary>
      <form
        method="get"
        action={action}
        className="absolute right-0 z-20 mt-2 grid w-72 gap-3 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-md"
        data-export-form={name}
      >
        {filters.map(filter => (
          <label key={filter.name} className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">{filter.label}</span>
            <select
              name={filter.name}
              defaultValue=""
              className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <option value="">{t('documents.export.all')}</option>
              {filter.options.map(o => (
                <option key={o.value} value={o.value}>
                  {text(o)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <div className="flex gap-2">
          <button type="submit" name="format" value="csv" className={cn(buttonVariants({ size: 'sm' }), 'flex-1')} data-export-format="csv">
            <FileSpreadsheetIcon /> CSV
          </button>
          <button
            type="submit"
            name="format"
            value="pdf"
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex-1')}
            data-export-format="pdf"
          >
            <FileTextIcon /> PDF
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{t('documents.export.hint')}</p>
      </form>
    </details>
  )
}
