import { ChevronRightIcon, ScanLineIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Notice } from '@/components/elise'
import { requireUser } from '@/lib/auth'
import { getT } from '@/lib/i18n'
import { scannerApi } from '@/lib/services'
import { scanStatus } from './[id]/status'
import { ScanConsole } from './scan-console'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('pemerintah.security.metaTitle') }
}

export default async function SecurityPage() {
  const user = await requireUser('/pemerintah/keamanan')
  const t = await getT()
  const api = scannerApi(user)
  const res = await api.scans()
  const scans = res.ok ? res.data : []

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-medium">
          <ScanLineIcon className="size-5 text-primary" />
          {t('pemerintah.security.title')}
        </h1>
        <p className="text-[13px] text-muted-foreground">{t('pemerintah.security.lead')}</p>
      </header>

      {!api.configured && <Notice>{t('pemerintah.security.notConfigured')}</Notice>}

      <ScanConsole configured={api.configured} />

      <section className="space-y-2">
        <h2 className="text-[13px] font-medium text-muted-foreground">{t('pemerintah.security.list.title')}</h2>
        {!res.ok && api.configured ? (
          <Notice>{res.error}</Notice>
        ) : scans.length === 0 ? (
          <div className="rounded-xl border bg-card p-6 text-center text-[13px] text-muted-foreground">
            {t('pemerintah.security.list.empty')}
          </div>
        ) : (
          <ul className="space-y-2">
            {scans.map(s => {
              const st = scanStatus(s.status, t)
              const total = s.findings ? s.findings.critical + s.findings.high + s.findings.medium + s.findings.low : 0
              const severe = s.findings ? s.findings.critical + s.findings.high : 0
              return (
                <li key={s.id}>
                  <Link
                    href={`/pemerintah/keamanan/${encodeURIComponent(s.id)}`}
                    className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 transition-colors hover:border-ring"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {s.name || s.description || t('pemerintah.scan.untitled', { id: s.id })}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <span className={`size-1.5 rounded-full ${st.dot}`} />
                          {st.label}
                        </span>
                        <span>·</span>
                        <span>
                          {t('pemerintah.security.list.findings', { count: total })}
                          {severe > 0 && s.findings ? (
                            <span className="ml-1 text-bad-foreground">
                              {t('pemerintah.security.list.severe', { critical: s.findings.critical, high: s.findings.high })}
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </div>
                    <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
