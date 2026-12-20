import { didOf } from '@elise/credentials'
import { ShieldCheckIcon } from 'lucide-react'
import type { Metadata } from 'next'
import { Address } from '@/components/address'
import { Banner, Card, Hash, Notice, PageHeader, TechDetails } from '@/components/elise'
import { StudentWallet } from '@/components/student-wallet'
import { Badge } from '@/components/ui/badge'
import { ContextAddresses, WalletCard } from '@/components/wallet'
import { requireUser, studentWallet } from '@/lib/auth'
import { didTarget } from '@/lib/chain'
import { getI18n, getT, rich, type T } from '@/lib/i18n'
import { type DidAttribute, identityApi, identityConfigured } from '@/lib/identity'
import { registerWallet } from '../actions'
import { bindNik, revokeNik } from './actions'
import { BindNikForm, IdentityPackageNote, RevokeNikForm } from './identity-forms'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())('mahasiswa.identity.metaTitle') }
}

function NikBadge({ nik, t }: { nik: DidAttribute | null; t: T }) {
  if (!nik) return <Badge tone="outline">{t('mahasiswa.identity.badge.none')}</Badge>
  if (!nik.active)
    return <Badge tone="warn">{nik.validTo === 0 ? t('mahasiswa.identity.badge.revoked') : t('mahasiswa.identity.badge.expired')}</Badge>
  return nik.relayed ? (
    <Badge tone="ok">{t('mahasiswa.identity.badge.verified')}</Badge>
  ) : (
    <Badge tone="warn">{t('mahasiswa.identity.badge.self')}</Badge>
  )
}

export default async function StudentIdentityPage() {
  const user = await requireUser('/mahasiswa/identitas')
  const { t, f } = await getI18n()
  let target: ReturnType<typeof didTarget> = null
  let chainError: string | null = null
  try {
    target = didTarget()
  } catch (e) {
    chainError = (e as Error).message
  }
  const api = identityApi(user)
  // the DID is the student's DID-only address: a NIK bound to it can't be linked to their diploma or scholarships
  const wallet = (await studentWallet(user, 'did')) as `0x${string}` | null
  const [doc, mine] = await Promise.all([wallet ? api.did(wallet) : Promise.resolve(null), api.mine()])
  const bindings = mine.ok ? mine.data : []
  const active = bindings.find(b => b.state === 'active') ?? null
  const nik = doc?.ok ? doc.data.nik : null
  const others = doc?.ok ? doc.data.attributes.filter(a => a !== nik && !(nik && a.name === nik.name && a.value === nik.value)) : []

  return (
    <StudentWallet user={user}>
      <PageHeader label={t('mahasiswa.label', { nim: user.nim ?? '' })} title={t('mahasiswa.identity.title')}>
        {t('mahasiswa.identity.lead')}
      </PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid gap-6">
          {!identityConfigured() && <Notice>{t('mahasiswa.identity.notConfigured')}</Notice>}
          {chainError && <Notice>{chainError}</Notice>}
          {!mine.ok && identityConfigured() && <Notice>{mine.error}</Notice>}

          <Card
            title={t('mahasiswa.identity.card.title')}
            description={t('mahasiswa.identity.card.lead')}
            actions={doc?.ok ? <NikBadge nik={nik} t={t} /> : undefined}
            contentClassName="grid gap-4"
            data-section="did"
          >
            {!wallet ? (
              <Banner tone="warn">{t('mahasiswa.identity.noWallet')}</Banner>
            ) : (
              <>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">{t('mahasiswa.identity.identifier')}</p>
                  <Address value={didOf(wallet)} head={18} tail={8} className="text-sm" data-did={didOf(wallet)} />
                </div>
                {doc && !doc.ok && <Notice>{doc.error}</Notice>}
                {doc?.ok && nik?.active && (
                  <Banner tone="ok" icon={<ShieldCheckIcon />} data-binding="active">
                    {nik.relayed ? t('mahasiswa.identity.boundVerified') : t('mahasiswa.identity.boundSelf')}{' '}
                    {t('mahasiswa.identity.validUntil', { date: f.date(nik.validTo) })}
                  </Banner>
                )}
                {doc?.ok && nik && !nik.active && (
                  <Banner tone="muted" data-binding="revoked">
                    {nik.validTo === 0 ? t('mahasiswa.identity.lastRevoked') : t('mahasiswa.identity.lastExpired')}
                  </Banner>
                )}
              </>
            )}
            {doc?.ok && (
              <TechDetails
                rows={[
                  ['DID', <span key="d">{doc.data.did}</span>],
                  [t('mahasiswa.identity.tech.owner'), <span key="o">{doc.data.owner}</span>],
                  ['Registry (EthereumDIDRegistry)', <span key="r">{doc.data.registry}</span>],
                  [t('mahasiswa.identity.tech.nonce'), doc.data.nonce],
                  [t('mahasiswa.identity.tech.commitment'), nik ? <span key="c">{nik.value}</span> : '-'],
                  [t('mahasiswa.identity.tech.tx'), nik ? <Hash key="t" value={nik.txHash} head={12} tail={10} /> : '-'],
                  [t('mahasiswa.identity.tech.others'), others.length ? others.map(a => a.label ?? a.name).join(', ') : '-'],
                ]}
              />
            )}
          </Card>

          {wallet && doc?.ok && target && (
            <Card
              title={active ? t('mahasiswa.identity.bind.titleActive') : t('mahasiswa.identity.bind.title')}
              description={
                active ? t('mahasiswa.identity.bind.leadActive', { date: f.date(active.createdAt) }) : t('mahasiswa.identity.bind.lead')
              }
              contentClassName="grid gap-4"
              data-section="ikat-nik"
            >
              {active ? (
                <>
                  <IdentityPackageNote login={user.login} commitment={active.commitment} />
                  <RevokeNikForm
                    login={user.login}
                    wallet={wallet}
                    target={target}
                    nonce={doc.data.nonce}
                    commitment={active.commitment}
                    action={revokeNik}
                  />
                </>
              ) : (
                <BindNikForm
                  login={user.login}
                  name={user.name}
                  did={doc.data.did}
                  wallet={wallet}
                  target={target}
                  nonce={doc.data.nonce}
                  action={bindNik}
                />
              )}
            </Card>
          )}

          <Card
            title={t('mahasiswa.identity.privacy.title')}
            contentClassName="grid gap-2 text-sm text-muted-foreground"
            data-section="privasi"
          >
            <p>{rich(t('mahasiswa.identity.privacy.p1'), { b: c => <strong className="font-medium text-foreground">{c}</strong> })}</p>
            <p>{t('mahasiswa.identity.privacy.p2')}</p>
            <TechDetails
              rows={[
                [t('mahasiswa.identity.privacy.fingerprint'), t('mahasiswa.identity.privacy.fingerprintValue')],
                [t('mahasiswa.identity.privacy.recording'), t('mahasiswa.identity.privacy.recordingValue')],
              ]}
            />
          </Card>
        </div>
        <div className="grid gap-6">
          <WalletCard
            login={user.login}
            register={registerWallet}
            purpose={t('mahasiswa.identity.wallet.purpose')}
            registeredNote={t('mahasiswa.identity.wallet.registered')}
          />
          <ContextAddresses />
        </div>
      </div>
    </StudentWallet>
  )
}
