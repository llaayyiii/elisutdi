'use client'
// "Prove I'm the holder": the student pastes (or opens through the checker's QR) a one-time holder request, sees in
// plain words who asks and for what, and signs it in this browser with the key of the credential's own address (the
// diploma or card context key, from the demo wallet or the Privy wallet's seed). The answer is a short code + QR to
// give back. Nothing goes to the server; requests that are expired, for another credential, or name another holder
// address are refused before anything is signed (lib/holder-proof.ts).
import { encodeHolderResponse } from '@elise/credentials'
import { FingerprintIcon, KeyRoundIcon, MailIcon, RotateCcwIcon } from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useRef, useState, useTransition } from 'react'
import { CopyButton } from '@/components/copy-button'
import { Banner, Card, TechDetails } from '@/components/elise'
import { Button } from '@/components/ui/button'
import { Field, Textarea } from '@/components/ui/input'
import { useSignerFor, useWallet } from '@/components/wallet'
import { type HeldCredential, type ReadRequest, readHolderRequest, requestFromSearch } from '@/lib/holder-proof'
import { useI18n } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import { holderProof } from '@/lib/signing'

const nowSec = () => Math.floor(Date.now() / 1000)
/** Names from a request are shown as text; angle brackets would read as markup in rich(). */
const plain = (s: string) => s.replace(/[<>]/g, '')

export function HolderProofCard({ credential }: { credential: HeldCredential }) {
  const { t, f } = useI18n()
  const signer = useSignerFor(credential.holder)
  const wallet = useWallet()
  const [input, setInput] = useState('')
  const [request, setRequest] = useState<ReadRequest | null>(null)
  const [answer, setAnswer] = useState<{ code: string; qr: string | null; until: number; who: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const card = useRef<HTMLDivElement>(null)
  const what = t(credential.kind === 'diploma' ? 'mahasiswa.holder.what.diploma' : 'mahasiswa.holder.what.card', {
    id: String(credential.id),
  })

  const read = (value: string) => {
    setAnswer(null)
    setError(null)
    setRequest(readHolderRequest(value, [credential], nowSec()))
  }

  // a QR from the checker opens this page with ?tantangan=<code>
  useEffect(() => {
    const code = requestFromSearch(window.location.search)
    if (!code) return
    setInput(code)
    setRequest(readHolderRequest(code, [credential], nowSec()))
    card.current?.scrollIntoView({ block: 'start' })
  }, [credential])

  const who =
    request?.ok === true
      ? t(request.who.kind === 'api' ? 'mahasiswa.holder.who.api' : 'mahasiswa.holder.who.site', { name: plain(request.who.name) })
      : ''

  const sign = () =>
    start(async () => {
      if (request?.ok !== true) return
      if (!signer.sign) return setError(signer.problem ?? t('mahasiswa.wallet.notReady'))
      // the request may have run out while it was on screen
      const fresh = readHolderRequest(input, [credential], nowSec())
      if (!fresh.ok) return setRequest(fresh)
      try {
        const signature = await signer.sign(holderProof(fresh.challenge))
        const code = encodeHolderResponse({ nonce: fresh.challenge.nonce, signature })
        const qr = await QRCode.toDataURL(code, { errorCorrectionLevel: 'M', margin: 1, width: 320 }).catch(() => null)
        setAnswer({ code, qr, until: fresh.challenge.expiresAt, who })
      } catch (e) {
        setError(t('mahasiswa.signFailed', { message: (e as Error).message }))
      }
    })

  const reset = () => {
    setInput('')
    setRequest(null)
    setAnswer(null)
    setError(null)
  }

  return (
    <div ref={card} className="scroll-mt-20">
      <Card
        title={t('mahasiswa.holder.title')}
        description={t(credential.kind === 'diploma' ? 'mahasiswa.holder.lead.diploma' : 'mahasiswa.holder.lead.card')}
        contentClassName="grid gap-4"
        data-section="bukti-pemegang"
        data-holder-step={answer ? 'answered' : request?.ok ? 'review' : request ? 'refused' : 'idle'}
      >
        {answer ? (
          <div className="grid gap-4" data-holder-answer={answer.code}>
            <p className="text-sm font-medium">{t('mahasiswa.holder.answer.title')}</p>
            <div className="flex flex-wrap items-start gap-4">
              {answer.qr && (
                <div className="grid size-44 shrink-0 place-items-center rounded-md border bg-white p-1.5">
                  {/* biome-ignore lint/performance/noImgElement: the QR is a data: URL generated in the browser; next/image cannot optimise it */}
                  <img src={answer.qr} alt={t('mahasiswa.holder.answer.qrAlt')} className="size-full" />
                </div>
              )}
              <div className="grid min-w-0 flex-1 content-start gap-2 text-sm">
                <p className="text-muted-foreground">
                  {t('mahasiswa.holder.answer.hint', { who: answer.who, until: f.dateTime(answer.until * 1000) })}
                </p>
                <p className="font-mono text-xs leading-relaxed break-all text-foreground/80">{answer.code}</p>
                <div className="flex flex-wrap gap-2">
                  <CopyButton value={answer.code} label={t('mahasiswa.holder.answer.copy')} copiedLabel={t('common.action.copied')} />
                  <Button size="sm" variant="ghost" onClick={reset}>
                    <RotateCcwIcon /> {t('mahasiswa.holder.answer.another')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : request?.ok ? (
          <div className="grid gap-3" data-holder-request={request.challenge.nonce}>
            <Banner tone="info" icon={<FingerprintIcon />}>
              <span className="grid gap-1">
                <span data-holder-who={request.who.name}>
                  {rich(t('mahasiswa.holder.asking', { who, what }), { b: c => <span className="font-semibold">{c}</span> })}
                </span>
                <span className="text-xs opacity-90">
                  {t('mahasiswa.holder.validity', {
                    from: f.dateTime(request.challenge.issuedAt * 1000),
                    until: f.dateTime(request.challenge.expiresAt * 1000),
                  })}
                </span>
              </span>
            </Banner>
            <p className="text-sm text-muted-foreground">{t('mahasiswa.holder.sends', { what })}</p>
            <p className="text-sm">{t('mahasiswa.holder.caution')}</p>
            {signer.problem && <WalletProblem problem={signer.problem} wallet={wallet} />}
            {error && <Banner tone="bad">{error}</Banner>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={sign} disabled={pending || !signer.sign} data-holder-sign>
                <FingerprintIcon /> {pending ? t('mahasiswa.holder.signing') : t('mahasiswa.holder.sign')}
              </Button>
              <Button size="sm" variant="ghost" onClick={reset} disabled={pending}>
                {t('mahasiswa.holder.cancel')}
              </Button>
            </div>
            <TechDetails
              rows={[
                [t('mahasiswa.holder.tech.holder'), <span key="h">{request.challenge.holder}</span>],
                [
                  t('mahasiswa.holder.tech.domain'),
                  `ELISE holder proof · chain ${request.challenge.chainId} · ${request.challenge.contract}`,
                ],
              ]}
            />
          </div>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={e => {
              e.preventDefault()
              read(input)
            }}
            data-form="bukti-pemegang"
          >
            <Field label={t('mahasiswa.holder.input')} htmlFor="holder-request" hint={t('mahasiswa.holder.inputHint')}>
              <Textarea
                id="holder-request"
                rows={3}
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder="ELISE-HC1.…"
                className="font-mono text-xs"
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
            {request && !request.ok && (
              <Banner tone="bad" data-holder-refused={request.reason}>
                {t(`mahasiswa.holder.refuse.${request.reason}`)}
              </Banner>
            )}
            <div>
              <Button size="sm" type="submit" disabled={!input.trim()} data-holder-read>
                {t('mahasiswa.holder.read')}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  )
}

/** Why the wallet in this browser can't sign for the credential's address, with a way to open the right one. */
function WalletProblem({ problem, wallet }: { problem: string; wallet: ReturnType<typeof useWallet> }) {
  const { t } = useI18n()
  const [pending, start] = useTransition()
  return (
    <Banner tone="warn" data-holder-wallet="problem">
      <span className="grid gap-2">
        <span>{problem}</span>
        {!wallet.address && wallet.ready && !wallet.error && (
          <span className="flex flex-wrap gap-2">
            {wallet.importDev ? (
              <Button size="sm" variant="outline" onClick={wallet.importDev} data-wallet="import-dev">
                <KeyRoundIcon /> {t('common.wallet.useDevKey', { index: wallet.devIndex ?? 0 })}
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => start(async () => void (await wallet.connect()))}>
                {wallet.kind === 'privy' ? <MailIcon /> : <KeyRoundIcon />}
                {wallet.kind === 'privy' ? t('common.wallet.connect') : t('common.wallet.createDemo')}
              </Button>
            )}
          </span>
        )}
      </span>
    </Banner>
  )
}
