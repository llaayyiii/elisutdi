'use client'
import { useEffect, useState } from 'react'
import { useI18n } from '@/lib/i18n/client'

/** Time left, counted down in the browser from what the chain said at render time. */
export function Countdown({ seconds, done }: { seconds: number; done?: string }) {
  const { t, f } = useI18n()
  const [left, setLeft] = useState(seconds)
  useEffect(() => {
    setLeft(seconds)
    const start = Date.now()
    const timer = setInterval(() => setLeft(seconds - Math.floor((Date.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [seconds])
  return (
    <span data-countdown={Math.max(0, left)} className="tabular-nums">
      {left > 0 ? t('common.countdown.left', { time: f.duration(left) }) : (done ?? t('common.countdown.done'))}
    </span>
  )
}
