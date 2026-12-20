// base64url (no padding) for packages carried in a URL fragment. Uses btoa/atob, available in browsers and Node.

export function toBase64Url(bytes: Uint8Array) {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

export function fromBase64Url(s: string) {
  const b = s.replaceAll('-', '+').replaceAll('_', '/')
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4))
  return Uint8Array.from(bin, c => c.charCodeAt(0))
}

/** JSON → UTF-8 → base64url. */
export const encodeJson = (v: unknown) => toBase64Url(new TextEncoder().encode(JSON.stringify(v)))

/** Accepts a bare fragment or a full link (everything up to the first `#` is dropped). Throws on bad input. */
export const decodeJson = (input: string): unknown =>
  JSON.parse(new TextDecoder().decode(fromBase64Url(input.trim().replace(/^[^#]*#/, ''))))

export type JsonObject = { readonly [key: string]: unknown }

/** The value as a plain object for field-by-field validation; anything that is not an object reads as `{}`. */
export const asObject = (v: unknown): JsonObject => (typeof v === 'object' && v !== null ? (v as JsonObject) : {})

/** An integer within [min, max]. */
export const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
