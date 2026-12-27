import { cardFieldLabel } from '@elise/credentials'
import { BanIcon, CheckCircle2Icon, ShieldAlertIcon } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Card, Hash, MonoLabel, Wordmark } from '@/components/elise'
import { LanguageToggle } from '@/components/language-toggle'
import { ThemeToggle } from '@/components/theme'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { config } from '@/lib/config'
import { demoSimActive } from '@/lib/demo-mode'
import { lookupDemoCard, lookupDemoDiploma, parseCardFieldsParam, parseCoursesParam } from '@/lib/demo-verify'
import { getI18n } from '@/lib/i18n'

type Props = {
  params: Promise<{ kind: string; id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { kind, id } = await params
  const { locale } = await getI18n()
  const label = kind === 'ktm' ? 'KTM' : locale === 'id' ? 'Ijazah' : 'Diploma'
  return { title: `${label} #${id} — ${locale === 'id' ? 'Verifikasi Simulasi' : 'Simulated Verification'}` }
}

export default async function DemoVerifyPage({ params, searchParams }: Props) {
  if (!demoSimActive()) notFound()
  const { kind, id: rawId } = await params
  const query = await searchParams
  const id = Number(rawId)
  if ((kind !== 'ijazah' && kind !== 'ktm') || !Number.isInteger(id) || id <= 0) notFound()

  const { f, locale } = await getI18n()
  const isId = locale === 'id'
  const diploma = kind === 'ijazah' ? lookupDemoDiploma(id) : null
  const card = kind === 'ktm' ? lookupDemoCard(id) : null
  if (!diploma && !card) notFound()

  const verifierUrl = config().verifierUrl

  return (
    <div className="min-h-svh bg-background">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur-md md:px-8">
        <Link href="/">
          <Wordmark />
        </Link>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-8 md:py-12">
        <div role="status" className="flex items-start gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm text-foreground">
          <ShieldAlertIcon className="mt-0.5 size-5 shrink-0 text-warn-foreground" />
          <div>
            <p className="font-medium">
              {isId ? 'Mode Simulasi Demo — bukan verifikasi blockchain asli' : 'Demo Simulation Mode — not a live blockchain check'}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {isId
                ? 'QR ini membuka pratinjau data simulasi di portal ELISE Vercel karena node blockchain belum dihubungkan.'
                : 'This QR opens a simulated demo preview on this Vercel deployment because no live blockchain node is connected.'}
            </p>
          </div>
        </div>

        {diploma &&
          (() => {
            const allCodes = diploma.package.disclosures.map(d => d.record.courseCode)
            const selectedCodes = parseCoursesParam(query.c, allCodes)
            const revealed = diploma.package.disclosures.filter(d => selectedCodes.includes(d.record.courseCode))
            const vc = diploma.package.vc
            const achieved = vc.credentialSubject.achieved
            return (
              <>
                <section className="rounded-xl bg-cobalt p-6 text-white md:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <MonoLabel className="text-white/80">{isId ? 'PRATINJAU IJAZAH DEMO' : 'DEMO DIPLOMA PREVIEW'}</MonoLabel>
                    <Badge className="gap-1.5 bg-white/15 text-white">
                      <CheckCircle2Icon className="size-3.5" />
                      {isId ? `SIMULASI AKTIF #${diploma.tokenId}` : `SIMULATED ACTIVE #${diploma.tokenId}`}
                    </Badge>
                  </div>
                  <h1 className="mt-6 text-2xl font-normal tracking-[-0.02em] md:text-3xl">{vc.credentialSubject.name}</h1>
                  <p className="mt-1 text-white/85">{achieved.title}</p>
                  <dl className="mt-6 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="font-mono text-[10px] tracking-wider text-white/60 uppercase">{isId ? 'Kampus' : 'Campus'}</dt>
                      <dd className="mt-1">{vc.issuer.name}</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] tracking-wider text-white/60 uppercase">{isId ? 'Yudisium' : 'Graduated'}</dt>
                      <dd className="mt-1">{f.semester(diploma.semester)}</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] tracking-wider text-white/60 uppercase">{isId ? 'IPK' : 'GPA'}</dt>
                      <dd className="mt-1">{f.gpa(achieved.gpa)}</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[10px] tracking-wider text-white/60 uppercase">{isId ? 'SKS' : 'Credits'}</dt>
                      <dd className="mt-1">{achieved.credits}</dd>
                    </div>
                  </dl>
                </section>

                <Card
                  title={isId ? 'Mata kuliah yang dibuka' : 'Disclosed courses'}
                  description={
                    revealed.length
                      ? isId
                        ? `${revealed.length} dari ${diploma.package.disclosures.length} mata kuliah dipilih oleh pemegang ijazah.`
                        : `${revealed.length} of ${diploma.package.disclosures.length} courses disclosed by the holder.`
                      : isId
                        ? `Pemegang memilih menyembunyikan seluruh ${diploma.package.disclosures.length} mata kuliah.`
                        : `The holder chose to keep all ${diploma.package.disclosures.length} courses private.`
                  }
                >
                  {revealed.length > 0 ? (
                    <ul className="divide-y rounded-lg border text-sm">
                      {revealed.map(d => (
                        <li key={d.record.courseCode} className="flex items-center gap-3 px-3 py-2.5">
                          <span className="font-mono text-xs text-muted-foreground">{d.record.courseCode}</span>
                          <span className="min-w-0 flex-1">{d.title}</span>
                          <span className="font-medium">{d.record.letterGrade}</span>
                          <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">
                            {f.scoreX100(d.record.scoreX100)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      {isId
                        ? 'Hanya data pokok kelulusan yang dibagikan pada tautan ini.'
                        : 'Only core graduation details are shared on this link.'}
                    </p>
                  )}
                </Card>

                <Card title={isId ? 'Identitas teknis (simulasi)' : 'Technical details (simulated)'}>
                  <dl className="grid gap-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="text-muted-foreground">{isId ? 'Dompet pemegang' : 'Holder wallet'}</dt>
                      <dd>
                        <Hash value={diploma.holder} head={10} tail={8} />
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="text-muted-foreground">{isId ? 'Tanggal terbit' : 'Issued on'}</dt>
                      <dd>{f.date(vc.validFrom)}</dd>
                    </div>
                  </dl>
                </Card>
              </>
            )
          })()}

        {card &&
          (() => {
            const fields = parseCardFieldsParam(query.f)
            const map = Object.fromEntries(card.package.disclosures.map(d => [d.field, d.value]))
            const revoked = card.state === 'DICABUT'
            return (
              <>
                <section className={`rounded-xl p-6 text-white md:p-8 ${revoked ? 'bg-destructive' : 'bg-cobalt'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <MonoLabel className="text-white/80">{isId ? 'PRATINJAU KTM DIGITAL DEMO' : 'DEMO STUDENT CARD PREVIEW'}</MonoLabel>
                    <Badge className="gap-1.5 bg-white/15 text-white">
                      {revoked ? <BanIcon className="size-3.5" /> : <CheckCircle2Icon className="size-3.5" />}
                      {revoked ? (isId ? 'DICABUT (SIMULASI)' : 'REVOKED (SIMULATED)') : isId ? 'AKTIF (SIMULASI)' : 'ACTIVE (SIMULATED)'}
                    </Badge>
                  </div>
                  <div className="mt-6 flex items-center gap-4">
                    {fields.includes('foto') && card.photo && (
                      // biome-ignore lint/performance/noImgElement: inline SVG data URL for demo portrait
                      <img src={card.photo} alt={card.name} className="h-24 w-18 rounded-lg border border-white/25 object-cover" />
                    )}
                    <div>
                      <h1 className="text-2xl font-normal tracking-[-0.02em]">
                        {fields.includes('nama') ? map.nama : isId ? 'Nama disembunyikan' : 'Name hidden'}
                      </h1>
                      <p className="mt-1 text-white/85">{card.package.claims.issuerName}</p>
                      <p className="mt-1 text-xs text-white/70">
                        {isId ? `Berlaku hingga ${f.date(card.validUntil)}` : `Valid until ${f.date(card.validUntil)}`}
                      </p>
                    </div>
                  </div>
                  {revoked && card.revoked?.reason && (
                    <p className="mt-4 rounded-lg bg-black/20 px-3 py-2 text-sm">{card.revoked.reason}</p>
                  )}
                </section>

                <Card title={isId ? 'Data kartu yang dibuka' : 'Disclosed card fields'}>
                  <dl className="divide-y rounded-lg border text-sm">
                    {fields
                      .filter(field => field !== 'foto')
                      .map(field => (
                        <div key={field} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                          <dt className="text-muted-foreground">{cardFieldLabel(field, locale)}</dt>
                          <dd className="font-medium">{map[field]}</dd>
                        </div>
                      ))}
                  </dl>
                </Card>
              </>
            )
          })()}

        <div className="flex flex-wrap gap-3">
          <Link href="/" className={buttonVariants({ variant: 'default', size: 'sm' })}>
            {isId ? 'Kembali ke beranda ELISE' : 'Back to ELISE home'}
          </Link>
          <a href={verifierUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {isId ? 'Buka verifikasi publik (chain asli)' : 'Open public verifier (live chain)'}
          </a>
        </div>
      </main>
    </div>
  )
}
