'use client'
import { CheckIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/client'

export function CopyButton({
  value,
  label,
  copiedLabel,
  size = 'sm',
  variant = 'outline',
}: {
  value: string
  label?: string
  copiedLabel?: string
  size?: 'sm' | 'default'
  variant?: 'outline' | 'default' | 'secondary'
}) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const area = document.createElement('textarea')
      area.value = value
      document.body.append(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <Button size={size} variant={variant} onClick={copy} data-copy={value} aria-live="polite">
      {copied ? <CheckIcon /> : <CopyIcon />}
      {copied ? (copiedLabel ?? t('common.action.copied')) : (label ?? t('common.action.copy'))}
    </Button>
  )
}
