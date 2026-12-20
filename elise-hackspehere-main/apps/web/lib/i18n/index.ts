// `@/lib/i18n`: the server entry. Client components import from `@/lib/i18n/client` instead (docs/i18n.md).
export { DEFAULT_LOCALE, isLocale, LOCALES, type Locale } from './core.ts'
export { type Format, makeFormat } from './format.ts'
export type { Area, Messages, MsgKey, PlainKey, T } from './messages/index.ts'
export { rich } from './rich.ts'
export { getI18n, getLocale, getT, translatorFor } from './server.ts'
