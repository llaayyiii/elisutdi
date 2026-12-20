// "Confirm the holder" under a diploma or KTM that verified: a one-time request (code + QR) the person presenting
// signs in the ELISE portal with the key of the holder address, and the check of their answer. Everything stays in
// this tab; the result goes to the "How this was checked" list through `onResult`.
import { encodeHolderChallenge, type HolderChallenge } from '@elise/credentials'
import QRCode from 'qrcode'
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from './i18n.tsx'
import { dateLabel } from './lib/format.ts'
import { challengeQrText, checkAnswer, type HolderKindView, issueChallenge, nowSec, sessionHolderStore } from './lib/holder.ts'
import type { HolderState } from './lib/how.ts'
import { CheckIcon, CrossIcon } from './ui.tsx'

type Props = {
  kind: HolderKindView
  chainId: number
  contract: `0x${string}`
  credentialId: number
  holder: `0x${string}`
  portalUrl: string | null
  state: HolderState
  onResult: (s: HolderState) => void
}

type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorClass = new (opts: { formats: string[] }) => Detector
const detectorClass = (): DetectorClass | null =>
  typeof window !== 'undefined' && 'BarcodeDetector' in window && typeof navigator.mediaDevices?.getUserMedia === 'function'
    ? ((window as unknown as { BarcodeDetector: DetectorClass }).BarcodeDetector ?? null)
    : null

export function HolderPanel(p: Props) {
  const { t, locale } = useI18n()
  const store = useMemo(sessionHolderStore, [])
  const [challenge, setChallenge] = useState<HolderChallenge | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [now, setNow] = useState(nowSec)
  const what = t(`holder.what.${p.kind}`)
  const verifier = window.location.origin
  const expect = {
    chainId: p.chainId,
    contract: p.contract,
    kind: p.kind === 'ijazah' ? 'diploma' : 'card',
    credentialId: p.credentialId,
    holder: p.holder,
    verifier,
  } as const
  const code = challenge ? encodeHolderChallenge(challenge) : ''
  const expired = !!challenge && now > challenge.expiresAt
  const canScan = useMemo(() => detectorClass() !== null, [])

  useEffect(() => {
    if (!challenge) return
    const id = window.setInterval(() => setNow(nowSec()), 1000)
    return () => window.clearInterval(id)
  }, [challenge])

  useEffect(() => {
    if (!code) return
    let live = true
    QRCode.toDataURL(challengeQrText(p.portalUrl, p.kind, code), { errorCorrectionLevel: 'L', margin: 1, width: 360 }).then(
      src => live && setQr(src),
      () => live && setQr(null),
    )
    return () => {
      live = false
    }
  }, [code, p.portalUrl, p.kind])

  function start() {
    const ch = issueChallenge(store, expect)
    setChallenge(ch)
    setQr(null)
    setNow(nowSec())
    setAnswer('')
    p.onResult({ state: 'linkOnly' })
  }

  async function check(value: string) {
    setBusy(true)
    try {
      p.onResult(await checkAnswer(store, value, expect))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (answer.trim()) void check(answer)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  const result = p.state.state === 'confirmed' || p.state.state === 'failed' ? p.state : null
  return (
    <section className="card card-pad holder" data-holder={p.state.state} aria-live="polite">
      <h2 className="h3">{t('holder.title')}</h2>
      <p className="muted small">{t('holder.lead', { what })}</p>

      {result?.state === 'confirmed' ? (
        <div className="holder-result holder-result-ok" data-holder-result="confirmed">
          <span className="mark mark-ok" aria-hidden>
            <CheckIcon />
          </span>
          <div>
            <p className="check-title">{t('holder.ok.title')}</p>
            <p className="check-text">{t('holder.ok.text', { what })}</p>
          </div>
        </div>
      ) : result?.state === 'failed' ? (
        <div className="holder-result holder-result-fail" data-holder-result="failed" data-reason={result.reason}>
          <span className="mark mark-fail" aria-hidden>
            <CrossIcon />
          </span>
          <div>
            <p className="check-title">{t('holder.fail.title')}</p>
            <p className="check-text">{t(`holder.reason.${result.reason}`)}</p>
          </div>
        </div>
      ) : null}

      {!challenge ? (
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={start} data-holder-start>
            {t('holder.start')}
          </button>
        </div>
      ) : (
        <>
          <ol className="holder-steps">
            <li>
              <p className="small">{t('holder.step1', { what, host: window.location.host })}</p>
              <div className="holder-request">
                <div className="holder-qr">
                  {qr ? (
                    <img src={qr} alt={t('holder.qrAlt')} data-holder-qr />
                  ) : (
                    <span className="muted small">{t('holder.qrPreparing')}</span>
                  )}
                </div>
                <div className="holder-code-box">
                  <p className="paste-label small">{t('holder.code')}</p>
                  <code className="holder-code" data-holder-challenge={code}>
                    {code}
                  </code>
                  <p className={`small ${expired ? 'bad' : 'muted'}`} data-holder-expired={expired ? 'true' : 'false'}>
                    {expired ? t('holder.expired') : t('holder.expires', { time: dateLabel(challenge.expiresAt, true, locale) })}
                  </p>
                  <div className="actions">
                    <button type="button" className="btn" onClick={copy}>
                      {copied ? t('holder.copied') : t('holder.copy')}
                    </button>
                    <button type="button" className="btn" onClick={start} data-holder-new>
                      {t('holder.new')}
                    </button>
                  </div>
                </div>
              </div>
            </li>
            <li>
              <form className="paste" onSubmit={submit} noValidate>
                <label htmlFor="holder-answer" className="paste-label small">
                  {t('holder.step2')}
                </label>
                <div className="paste-row">
                  <input
                    id="holder-answer"
                    className="input"
                    value={answer}
                    onChange={e => setAnswer(e.target.value)}
                    placeholder="ELISE-HR1.…"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={t('holder.answer')}
                    data-holder-answer
                  />
                  <button className="btn btn-primary" type="submit" disabled={busy || !answer.trim()} data-holder-check>
                    {t('holder.check')}
                  </button>
                </div>
              </form>
              {canScan &&
                (scanning ? (
                  <Scanner
                    onCode={v => {
                      setScanning(false)
                      setAnswer(v)
                      void check(v)
                    }}
                    onClose={() => setScanning(false)}
                  />
                ) : (
                  <div className="actions">
                    <button type="button" className="btn" onClick={() => setScanning(true)}>
                      {t('holder.scan')}
                    </button>
                  </div>
                ))}
            </li>
          </ol>
          <p className="muted small holder-relay">{t('holder.relay')}</p>
        </>
      )}
    </section>
  )
}

/** The camera, until a QR code holding an ELISE answer is seen (BarcodeDetector; the button is hidden without it). */
function Scanner({ onCode, onClose }: { onCode: (value: string) => void; onClose: () => void }) {
  const { t } = useI18n()
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const found = useRef(onCode)
  found.current = onCode
  useEffect(() => {
    const Detector = detectorClass()
    if (!Detector) return
    let stop = false
    let stream: MediaStream | null = null
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        const el = video.current
        if (stop || !el) return
        el.srcObject = stream
        await el.play()
        const detector = new Detector({ formats: ['qr_code'] })
        while (!stop) {
          const codes = await detector.detect(el).catch(() => [])
          const hit = codes.map(c => c.rawValue).find(v => v.includes('ELISE-HR1.'))
          if (hit) return found.current(hit)
          await new Promise(r => setTimeout(r, 250))
        }
      } catch (e) {
        if (!stop) setError((e as Error).message)
      }
    })()
    return () => {
      stop = true
      for (const track of stream?.getTracks() ?? []) track.stop()
    }
  }, [])
  return (
    <div className="holder-scan">
      {error ? (
        <p className="bad small">{t('holder.scanFailed', { message: error })}</p>
      ) : (
        <>
          <video ref={video} muted playsInline className="holder-video" />
          <p className="muted small">{t('holder.scanning')}</p>
        </>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose}>
          {t('holder.scanStop')}
        </button>
      </div>
    </div>
  )
}
