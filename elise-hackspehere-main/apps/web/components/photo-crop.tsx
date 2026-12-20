'use client'
import { ImageUpIcon } from 'lucide-react'
import { type FormEvent, startTransition, useActionState, useEffect, useRef, useState } from 'react'
import { FormMessage } from '@/components/action-form'
import { SubmitButton } from '@/components/submit-button'
import type { ActionState } from '@/lib/action-state'
import { useI18n } from '@/lib/i18n/client'

const OUT = { width: 600, height: 800 } // 3 × 4
const RATIO = OUT.width / OUT.height
const MAX_INPUT_BYTES = 15 * 1024 * 1024

/** The part of the image the crop keeps: a 3:4 window, `zoom` times smaller than the largest that fits, moved by x/y (−1…1). */
function cropRect(img: { width: number; height: number }, zoom: number, x: number, y: number) {
  const baseW = img.width / img.height > RATIO ? img.height * RATIO : img.width
  const baseH = baseW / RATIO
  const w = baseW / zoom
  const h = baseH / zoom
  return { sx: ((img.width - w) / 2) * (1 + x), sy: ((img.height - h) / 2) * (1 + y), sw: w, sh: h }
}

/**
 * Pick a JPEG or PNG, frame it 3 × 4 (zoom and move), and send a 600 × 800 JPEG made in the browser. The original never
 * leaves the device; the campus checks the result again (type by its bytes, size, frame).
 */
export function PhotoCrop({ action }: { action: (prev: ActionState, form: FormData) => Promise<ActionState> }) {
  const { t } = useI18n()
  const [state, run, busy] = useActionState(action, null)
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [x, setX] = useState(0)
  const [y, setY] = useState(0)
  const preview = useRef<HTMLCanvasElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const c = preview.current
    if (!c || !img) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const r = cropRect(img, zoom, x, y)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height)
  }, [img, zoom, x, y])

  useEffect(() => {
    if (state?.ok) {
      setImg(null)
      if (input.current) input.current.value = ''
    }
  }, [state])

  function choose(file: File | undefined) {
    setError(null)
    setImg(null)
    if (!file) return
    if (!['image/jpeg', 'image/png'].includes(file.type)) return setError(t('common.cards.photo.error.type'))
    if (file.size > MAX_INPUT_BYTES) return setError(t('common.cards.photo.error.large'))
    const url = URL.createObjectURL(file)
    const el = new Image()
    el.onload = () => {
      if (el.naturalWidth < 240 || el.naturalHeight < 320) setError(t('common.cards.photo.error.small'))
      else {
        setZoom(1)
        setX(0)
        setY(0)
        setImg(el)
      }
      URL.revokeObjectURL(url)
    }
    el.onerror = () => {
      setError(t('common.cards.photo.error.unreadable'))
      URL.revokeObjectURL(url)
    }
    el.src = url
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!img) return setError(t('common.cards.photo.error.none'))
    const out = document.createElement('canvas')
    out.width = OUT.width
    out.height = OUT.height
    const ctx = out.getContext('2d')
    if (!ctx) return setError(t('common.cards.photo.error.crop'))
    const r = cropRect(img, zoom, x, y)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, OUT.width, OUT.height)
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, OUT.width, OUT.height)
    out.toBlob(
      blob => {
        if (!blob) return setError(t('common.cards.photo.error.make'))
        const form = new FormData()
        form.set('file', new File([blob], 'pas-foto.jpg', { type: 'image/jpeg' }))
        startTransition(() => run(form))
      },
      'image/jpeg',
      0.9,
    )
  }

  const slider = (id: string, label: string, value: number, set: (n: number) => void, min: number, max: number) => (
    <label htmlFor={id} className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <input id={id} type="range" min={min} max={max} step={0.01} value={value} onChange={e => set(Number(e.target.value))} />
    </label>
  )

  return (
    <form onSubmit={submit} className="grid gap-4" data-form="pas-foto">
      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-input bg-card p-1.5">
        <label
          htmlFor="photo-file"
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 py-1 text-sm font-medium text-accent-foreground hover:bg-accent/80 [&_svg]:size-4"
        >
          <ImageUpIcon aria-hidden />
          {t('common.cards.photo.choose')}
        </label>
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          {img ? t('common.cards.photo.adjust') : t('common.cards.photo.types')}
        </span>
        <input
          ref={input}
          id="photo-file"
          type="file"
          accept="image/jpeg,image/png"
          className="sr-only"
          onChange={e => choose(e.target.files?.[0])}
        />
      </div>
      {img && (
        <div className="grid gap-4 sm:grid-cols-[9rem_minmax(0,1fr)]" data-crop>
          <canvas
            ref={preview}
            width={300}
            height={400}
            className="w-36 rounded-md border bg-white"
            aria-label={t('common.cards.photo.preview')}
          />
          <div className="grid content-start gap-3">
            {slider('photo-zoom', t('common.cards.photo.zoom'), zoom, setZoom, 1, 3)}
            {slider('photo-x', t('common.cards.photo.moveX'), x, setX, -1, 1)}
            {slider('photo-y', t('common.cards.photo.moveY'), y, setY, -1, 1)}
            <p className="text-xs text-muted-foreground">{t('common.cards.photo.tip')}</p>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-bad px-3.5 py-2.5 text-sm text-bad-foreground">
          {error}
        </p>
      )}
      <div>
        <SubmitButton pendingLabel={t('common.cards.photo.sending')} busy={busy} disabled={!img}>
          {t('common.cards.photo.submit')}
        </SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  )
}
