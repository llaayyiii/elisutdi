'use client'
import { useFormStatus } from 'react-dom'
import { setLanguage } from '@/lib/i18n/actions'
import { useI18n } from '@/lib/i18n/client'
import { LOCALES } from '@/lib/i18n/core'
import { cn } from '@/lib/utils'

function Option({ value, current }: { value: (typeof LOCALES)[number]; current: boolean }) {
  const { t } = useI18n()
  const { pending } = useFormStatus()
  return (
    <button
      type="submit"
      name="lang"
      value={value}
      disabled={current || pending}
      aria-pressed={current}
      title={t(`shell.language.${value}`)}
      lang={value}
      data-lang={value}
      className={cn(
        'h-6 rounded-full px-2 font-mono text-[11px] font-medium uppercase transition-colors disabled:cursor-default',
        current ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {value}
    </button>
  )
}

/** EN/ID quick switch; the full choice is in Settings. Saves the language preference cookie and re-renders. */
export function LanguageToggle({ className }: { className?: string }) {
  const { t, locale } = useI18n()
  return (
    <form
      action={setLanguage}
      className={cn('flex rounded-full border bg-card p-0.5', className)}
      aria-label={t('shell.language.toggle')}
      data-form="bahasa"
    >
      {LOCALES.map(l => (
        <Option key={l} value={l} current={l === locale} />
      ))}
    </form>
  )
}
