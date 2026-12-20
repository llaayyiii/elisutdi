import type { T } from '@/lib/i18n'

/** DocumentRegistry kinds (1–5) in the catalog's words, as the verifier names them. */
export const kindLabel = (t: T, kind: number) =>
  kind === 1 || kind === 2 || kind === 3 || kind === 4 || kind === 5
    ? t(`kampus.documents.kind.${kind}`)
    : t('kampus.documents.kind.unknown', { kind })
