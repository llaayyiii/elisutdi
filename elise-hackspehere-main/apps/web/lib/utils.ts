import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs))

/** "Dr. Rina Kusuma" → "RK". */
export const initials = (name: string) =>
  name
    .replace(/^(Dr|Prof|Ir)\.?\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0])
    .join('')
    .toUpperCase()
