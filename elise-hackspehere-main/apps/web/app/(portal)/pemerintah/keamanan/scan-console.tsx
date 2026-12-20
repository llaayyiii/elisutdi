'use client'
import { CheckIcon, CopyIcon, LoaderIcon, ShieldCheckIcon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Card } from '@/components/elise'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lib/i18n/client'
import { rich } from '@/lib/i18n/rich'
import type { ScanVerifyInit } from '@/lib/services'
import { startScan, verifyCheck, verifyInit } from './actions'

const field =
  'h-9 w-full rounded-md border bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring'

export function ScanConsole({ configured }: { configured: boolean }) {
  const { t } = useI18n()
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [mode, setMode] = useState<'recon' | 'active'>('recon')
  const [init, setInit] = useState<ScanVerifyInit | null>(null)
  const [verified, setVerified] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const reset = () => {
    setInit(null)
    setVerified(false)
  }

  function onVerifyInit() {
    if (!url.trim()) return
    setMsg(null)
    startTransition(async () => {
      const r = await verifyInit(url)
      if (r.ok) {
        setInit(r.data)
        setVerified(r.data.verified)
        if (r.data.verified) setMsg({ ok: true, text: t('pemerintah.security.console.alreadyVerified') })
      } else {
        setMsg({ ok: false, text: r.error })
      }
    })
  }

  function onCheck() {
    if (!init) return
    setMsg(null)
    startTransition(async () => {
      const r = await verifyCheck(init.domain)
      if (r.ok && r.data.verified) {
        setVerified(true)
        setMsg({ ok: true, text: t('pemerintah.security.console.ownershipVerified') })
      } else if (r.ok) {
        const detail = [
          r.data.dns_error && t('pemerintah.security.console.dnsError', { error: r.data.dns_error }),
          r.data.file_error && t('pemerintah.security.console.fileError', { error: r.data.file_error }),
        ]
          .filter(Boolean)
          .join(' · ')
        setMsg({
          ok: false,
          text: detail ? t('pemerintah.security.console.proofMissingDetail', { detail }) : t('pemerintah.security.console.proofMissing'),
        })
      } else {
        setMsg({ ok: false, text: r.error })
      }
    })
  }

  function onStart() {
    if (!init || !verified) return
    setMsg(null)
    startTransition(async () => {
      const r = await startScan({ url, name, mode })
      if (r.ok) {
        setUrl('')
        setName('')
        reset()
        setMsg({ ok: true, text: t('pemerintah.security.console.started') })
        router.refresh()
      } else {
        setMsg({ ok: false, text: r.error })
      }
    })
  }

  const spin = pending ? <LoaderIcon className="size-4 animate-spin" /> : null

  return (
    <Card title={t('pemerintah.security.console.title')} description={t('pemerintah.security.console.lead')}>
      <div className="space-y-5">
        {/* Step 1: register the domain */}
        <Step n={1} title={t('pemerintah.security.console.step1.title')} state={init ? 'done' : 'active'}>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id="scan-url"
              className={`${field} font-mono`}
              placeholder={t('pemerintah.security.console.step1.placeholder')}
              value={url}
              onChange={e => {
                setUrl(e.target.value)
                reset()
              }}
              disabled={!configured || pending}
            />
            <Button onClick={onVerifyInit} disabled={!configured || !url.trim() || pending}>
              {spin ?? <ShieldCheckIcon className="size-4" />}
              {init ? t('pemerintah.security.console.step1.reregister') : t('pemerintah.security.console.step1.register')}
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">{t('pemerintah.security.console.step1.hint')}</p>
        </Step>

        {/* Step 2: prove ownership */}
        {init && (
          <Step n={2} title={t('pemerintah.security.console.step2.title')} state={verified ? 'done' : 'active'}>
            {verified ? (
              <div className="flex items-center gap-2 text-[13px] font-medium text-ok-foreground">
                <CheckIcon className="size-4" /> {t('pemerintah.security.console.step2.verified', { domain: init.domain })}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {rich(t('pemerintah.security.console.step2.instructions', { domain: init.domain }), {
                    code: c => <span className="font-mono text-foreground">{c}</span>,
                  })}
                </p>
                <ProofRow label={t('pemerintah.security.console.step2.optionDns')} value={init.dns_value} />
                <ProofRow label={t('pemerintah.security.console.step2.optionFile', { url: init.file_url })} value={init.file_body} />
                <Button variant="outline" onClick={onCheck} disabled={pending}>
                  {spin ?? <ShieldCheckIcon className="size-4" />}
                  {t('pemerintah.security.console.step2.check')}
                </Button>
              </div>
            )}
          </Step>
        )}

        {/* Step 3: configure and start */}
        {verified && (
          <Step n={3} title={t('pemerintah.security.console.step3.title')} state="active" last>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="scan-name" className="text-xs text-muted-foreground">
                  {t('pemerintah.security.console.step3.nameLabel')}
                </label>
                <input
                  id="scan-name"
                  className={field}
                  placeholder={t('pemerintah.security.console.step3.namePlaceholder')}
                  value={name}
                  onChange={e => setName(e.target.value)}
                  disabled={pending}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-xs text-muted-foreground">{t('pemerintah.security.console.step3.depth')}</span>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <ModeOption
                    active={mode === 'recon'}
                    onClick={() => setMode('recon')}
                    title={t('pemerintah.security.console.step3.reconTitle')}
                    desc={t('pemerintah.security.console.step3.reconDesc')}
                  />
                  <ModeOption
                    active={mode === 'active'}
                    onClick={() => setMode('active')}
                    title={t('pemerintah.security.console.step3.activeTitle')}
                    desc={t('pemerintah.security.console.step3.activeDesc')}
                  />
                </div>
              </div>
              <Button onClick={onStart} disabled={pending}>
                {spin ?? <ShieldCheckIcon className="size-4" />}
                {t('pemerintah.security.console.step3.start')}
              </Button>
            </div>
          </Step>
        )}

        {msg && <p className={`text-sm ${msg.ok ? 'text-ok-foreground' : 'text-bad-foreground'}`}>{msg.text}</p>}
      </div>
    </Card>
  )
}

function Step({
  n,
  title,
  state,
  last = false,
  children,
}: {
  n: number
  title: string
  state: 'active' | 'done'
  last?: boolean
  children: React.ReactNode
}) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center">
        <div
          className={`grid size-7 shrink-0 place-items-center rounded-full border text-[12px] font-semibold ${
            state === 'done' ? 'border-ok-foreground/40 bg-ok text-ok-foreground' : 'border-primary bg-primary/10 text-foreground'
          }`}
        >
          {state === 'done' ? <CheckIcon className="size-3.5" /> : n}
        </div>
        {!last && <div className="mt-1 w-px flex-1 bg-border" />}
      </div>
      <div className="min-w-0 flex-1 pb-1">
        <div className="mb-2 text-sm font-medium">{title}</div>
        {children}
      </div>
    </div>
  )
}

function ProofRow({ label, value }: { label: string; value: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* ignore */
    }
  }
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border bg-background px-2 py-1.5 font-mono text-xs">{value}</code>
        <button
          type="button"
          onClick={copy}
          className="grid size-8 shrink-0 place-items-center rounded-md border text-muted-foreground transition-colors hover:text-foreground"
          aria-label={copied ? t('common.action.copied') : t('common.action.copy')}
          title={t('common.action.copy')}
        >
          {copied ? <CheckIcon className="size-3.5 text-ok-foreground" /> : <CopyIcon className="size-3.5" />}
        </button>
      </div>
    </div>
  )
}

function ModeOption({ active, onClick, title, desc }: { active: boolean; onClick: () => void; title: string; desc: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-lg border p-3 text-left transition-colors ${active ? 'border-primary ring-2 ring-ring' : 'hover:border-ring'}`}
    >
      <div className="text-sm font-medium">{title}</div>
      <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{desc}</div>
    </button>
  )
}
