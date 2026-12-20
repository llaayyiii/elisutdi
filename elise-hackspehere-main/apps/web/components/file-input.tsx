'use client'
import { FileUpIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useT } from '@/lib/i18n/client'

const ACCEPT = 'application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg'

/**
 * A document picker (PDF, PNG, JPEG) with labels in the interface language instead of the browser's own button text. The input itself
 * stays in the form; the campus checks the real type and size again.
 */
export function FileInput({
  id,
  name,
  required = false,
  accept = ACCEPT,
}: {
  id: string
  name: string
  required?: boolean
  /** what the picker offers (default: PDF, PNG, JPEG) */
  accept?: string
}) {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  useEffect(() => {
    const form = input.current?.form
    const clear = () => setChosen(null)
    form?.addEventListener('reset', clear)
    return () => form?.removeEventListener('reset', clear)
  }, [])
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-input bg-card p-1.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      <label
        htmlFor={id}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 py-1 text-sm font-medium text-accent-foreground hover:bg-accent/80 [&_svg]:size-4"
      >
        <FileUpIcon aria-hidden />
        {t('common.file.choose')}
      </label>
      <span className="min-w-0 truncate text-sm text-muted-foreground" data-chosen={chosen ? 'true' : 'false'}>
        {chosen ?? t('common.file.none')}
      </span>
      <input
        ref={input}
        id={id}
        name={name}
        type="file"
        accept={accept}
        required={required}
        className="sr-only"
        onChange={e => setChosen(e.target.files?.[0]?.name ?? null)}
      />
    </div>
  )
}
