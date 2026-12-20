// A small JSON Schema subset: what the guard asks models for, and checks again on every answer. Bounds (maxLength,
// maxItems, minimum, maximum) are enforced here; `wireSchema` strips them before a schema is sent to a provider, since
// structured-output implementations accept only part of JSON Schema.

export type Schema =
  | { type: 'object'; properties: Record<string, Schema>; required: string[]; additionalProperties: false; description?: string }
  | { type: 'array'; items: Schema; maxItems?: number; description?: string }
  | { type: 'string'; enum?: readonly string[]; maxLength?: number; description?: string }
  | { type: 'number' | 'integer'; enum?: readonly number[]; minimum?: number; maximum?: number; description?: string }
  | { type: 'boolean'; description?: string }
  | { anyOf: [Schema, { type: 'null' }]; description?: string }

export const nullable = (s: Schema): Schema => ({ anyOf: [s, { type: 'null' }] })

export const object = (properties: Record<string, Schema>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

/** Errors of `value` against `schema`, as "path: problem"; empty when valid. */
export function schemaErrors(schema: Schema, value: unknown, path = '$'): string[] {
  if ('anyOf' in schema) return value === null ? [] : schemaErrors(schema.anyOf[0], value, path)
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${path}: harus objek`]
      const v = value as Record<string, unknown>
      const errs: string[] = []
      for (const k of schema.required) if (!(k in v)) errs.push(`${path}.${k}: wajib`)
      for (const k of Object.keys(v)) {
        const s = schema.properties[k]
        if (!s) errs.push(`${path}.${k}: tidak dikenal`)
        else errs.push(...schemaErrors(s, v[k], `${path}.${k}`))
      }
      return errs
    }
    case 'array': {
      if (!Array.isArray(value)) return [`${path}: harus daftar`]
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return [`${path}: lebih dari ${schema.maxItems} butir`]
      return value.flatMap((x, i) => schemaErrors(schema.items, x, `${path}[${i}]`))
    }
    case 'string': {
      if (typeof value !== 'string') return [`${path}: harus teks`]
      if (schema.enum && !schema.enum.includes(value)) return [`${path}: nilai di luar daftar`]
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return [`${path}: lebih dari ${schema.maxLength} karakter`]
      return []
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`${path}: harus angka`]
      if (schema.type === 'integer' && !Number.isInteger(value)) return [`${path}: harus bilangan bulat`]
      if (schema.enum && !schema.enum.includes(value)) return [`${path}: nilai di luar daftar`]
      if (schema.minimum !== undefined && value < schema.minimum) return [`${path}: di bawah ${schema.minimum}`]
      if (schema.maximum !== undefined && value > schema.maximum) return [`${path}: di atas ${schema.maximum}`]
      return []
    }
    case 'boolean':
      return typeof value === 'boolean' ? [] : [`${path}: harus true/false`]
  }
}

/** The schema as sent to a provider: same shape, without the bounds only the guard enforces. */
export function wireSchema(schema: Schema): Record<string, unknown> {
  if ('anyOf' in schema) return { anyOf: [wireSchema(schema.anyOf[0]), { type: 'null' }] }
  const { description } = schema
  const d = description ? { description } : {}
  switch (schema.type) {
    case 'object':
      return {
        type: 'object',
        ...d,
        properties: Object.fromEntries(Object.entries(schema.properties).map(([k, s]) => [k, wireSchema(s)])),
        required: schema.required,
        additionalProperties: false,
      }
    case 'array':
      return { type: 'array', ...d, items: wireSchema(schema.items) }
    case 'string':
      return { type: 'string', ...d, ...(schema.enum ? { enum: [...schema.enum] } : {}) }
    case 'number':
    case 'integer':
      return { type: schema.type, ...d, ...(schema.enum ? { enum: [...schema.enum] } : {}) }
    case 'boolean':
      return { type: 'boolean', ...d }
  }
}
