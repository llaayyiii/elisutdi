import { AwardIcon, BanIcon, CheckCircle2Icon, IdCardIcon, ShieldAlertIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Card, MonoLabel, Wordmark } from '@/components/elise'
import { LanguageToggle } from '@/components/language-toggle'
import { ThemeToggle } from '@/components/theme'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { demoSimActive } from '@/lib/demo-mode'
import { getI18n } from '@/lib/i18n'

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getI18n()
  return { title: locale === 'id' ? 'Verifikasi Bukti — ELISE' : 'Verify Credentials — ELISE' }
}

export default async function VerifyHubPage() {
  const { locale } = await getI18n()
  const isId = locale === 'id'
  const sim = demoSimActive()

  const items = [
    {
      href: '/verifikasi/demo/ijazah/1?c=IF4101,IF3204',
      icon: AwardIcon,
      title: isId ? 'Ijazah Digital #1 — Siti Rahmawati' : 'Digital Diploma #1 — Siti Rahmawati',
      subtitle: isId
        ? 'S1 Informatika · Kampus Simulasi A · 2 mata kuliah dibuka'
        : 'S1 Informatika · Simulated Campus A · 2 courses disclosed',
      status: isId ? 'AKTIF' : 'ACTIVE',
      tone: 'ok' as const,
    },
    {
      href: '/verifikasi/demo/ijazah/1',
      icon: AwardIcon,
      title: isId ? 'Ijazah Digital #1 (Privat) — Siti Rahmawati' : 'Digital Diploma #1 (Private) — Siti Rahmawati',
      subtitle: isId ? 'S1 Informatika · Semua mata kuliah disembunyikan' : 'S1 Informatika · All courses hidden',
      status: isId ? 'AKTIF' : 'ACTIVE',
      tone: 'ok' as const,
    },
    {
      href: '/verifikasi/demo/ktm/1',
      icon: IdCardIcon,
      title: isId ? 'KTM Digital #1 — Dimas Pratama' : 'Digital Student ID #1 — Dimas Pratama',
      subtitle: isId ? 'S1 Informatika · Kampus Simulasi A' : 'S1 Informatika · Simulated Campus A',
      status: isId ? 'AKTIF' : 'ACTIVE',
      tone: 'ok' as const,
    },
    {
      href: '/verifikasi/demo/ktm/2',
      icon: IdCardIcon,
      title: isId ? 'KTM Digital #2 — Putri Lestari' : 'Digital Student ID #2 — Putri Lestari',
      subtitle: isId ? 'S1 Sistem Informasi · Kampus Simulasi B' : 'S1 Sistem Informasi · Simulated Campus B',
      status: isId ? 'AKTIF' : 'ACTIVE',
      tone: 'ok' as const,
    },
    {
      href: '/verifikasi/demo/ktm/3',
      icon: BanIcon,
      title: isId ? 'KTM Digital #3 — Bagus Saputra' : 'Digital Student ID #3 — Bagus Saputra',
      subtitle: isId ? 'S1 Sistem Informasi · Mengundurkan diri' : 'S1 Sistem Informasi · Withdrawn',
      status: isId ? 'DICABUT' : 'REVOKED',
      tone: 'bad' as const,
    },
  ]

  return (
    <div className="min-h-svh bg-background">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur-md md:px-8">
        <Link href="/">
          <Wordmark />
        </Link>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <ThemeToggle />
          <Link href="/masuk" className={buttonVariants({ size: 'sm' })}>
            {isId ? 'Masuk' : 'Sign in'}
          </Link>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-3xl gap-6 px-4 py-10 md:py-14">
        <section className="rounded-xl bg-cobalt p-6 text-white md:p-8">
          <MonoLabel className="text-white/80">{isId ? 'VERIFIKASI PUBLIK ELISE' : 'ELISE PUBLIC VERIFIER'}</MonoLabel>
          <h1 className="mt-4 text-3xl font-normal tracking-[-0.02em] md:text-4xl">
            {isId ? 'Periksa ijazah & KTM digital.' : 'Verify digital diplomas & student IDs.'}
          </h1>
          <p className="mt-3 max-w-xl text-sm text-white/80">
            {isId
              ? 'Pilih contoh kredensial demo di bawah atau pindai QR dari halaman Ijazah / KTM mahasiswa untuk melihat pratinjau verifikasi langsung tanpa login.'
              : 'Pick a demo credential below or scan the QR from a student diploma / ID page to view verification results without signing in.'}
          </p>
        </section>

        {sim && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-foreground"
          >
            <ShieldAlertIcon className="mt-0.5 size-5 shrink-0 text-warn-foreground" />
            <div>
              <p className="font-medium">
                {isId
                  ? 'Mode Simulasi Demo (Pengganti sementara verify.utdi.me)'
                  : 'Demo Simulation Mode (Local fallback for verify.utdi.me)'}
              </p>
              <p className="mt-0.5 text-muted-foreground">
                {isId
                  ? 'Halaman ini berjalan langsung di Vercel sehingga tidak terkena error 502 dari server verifier eksternal. Data yang ditampilkan adalah simulasi demo, bukan verifikasi blockchain sungguhan.'
                  : 'This page runs directly on Vercel so it avoids the external verifier 502 error. Displayed records are simulated demo data, not live blockchain proofs.'}
              </p>
            </div>
          </div>
        )}

        <Card
          title={isId ? 'Contoh kredensial demo' : 'Demo credentials to inspect'}
          description={
            isId
              ? 'Setiap tautan dapat dibuka langsung atau dibagikan melalui QR code.'
              : 'Each link opens directly without login and matches the scannable QR codes.'
          }
          flush
        >
          <ul className="divide-y">
            {items.map(item => {
              const Icon = item.icon
              return (
                <li key={item.href}>
                  <Link href={item.href} className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/60">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Icon className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{item.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>
                    </div>
                    <Badge tone={item.tone} className="shrink-0 gap-1">
                      {item.tone === 'ok' ? <CheckCircle2Icon className="size-3" /> : <BanIcon className="size-3" />}
                      {item.status}
                    </Badge>
                  </Link>
                </li>
              )
            })}
          </ul>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Link href="/" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {isId ? 'Kembali ke beranda' : 'Back to home'}
          </Link>
          <Link href="/transparansi" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {isId ? 'Transparansi tata kelola' : 'Governance transparency'}
          </Link>
          <Link href="/masuk" className={buttonVariants({ size: 'sm' })}>
            {isId ? 'Masuk ke portal' : 'Sign in to portal'}
          </Link>
        </div>
      </main>
    </div>
  )
}
