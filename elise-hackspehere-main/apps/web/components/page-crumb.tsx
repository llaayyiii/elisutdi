'use client'
import { usePathname } from 'next/navigation'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { useT } from '@/lib/i18n/client'

/** Institution › current page, by the longest matching path prefix. */
export function PageCrumb({ root, titles }: { root: string; titles: Record<string, string> }) {
  const path = usePathname()
  const t = useT()
  const key = Object.keys(titles)
    .filter(k => path === k || path.startsWith(`${k}/`))
    .sort((a, b) => b.length - a.length)[0]
  const title = key ? titles[key] : undefined
  return (
    <Breadcrumb className="min-w-0" aria-label={t('shell.breadcrumb')}>
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="hidden truncate md:inline-flex" data-org>
          {root}
        </BreadcrumbItem>
        {title && (
          <>
            <BreadcrumbSeparator className="hidden md:block" />
            <BreadcrumbItem>
              <BreadcrumbPage>{title}</BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
