// Model providers. Each takes a system prompt, one user prompt (untrusted parts already fenced), optional attachments
// (the campus's own PDF or image, only for the document check) and a JSON schema, and returns the parsed JSON answer.
// No provider gets tools: the CLI runs with every built-in tool disabled, the APIs get none.
//
//   ELISE_AI_PROVIDER=off          default; every feature shows "AI belum dikonfigurasi"
//   ELISE_AI_PROVIDER=claude-cli   local testing with the developer's own `claude` login (claude -p)
//   ELISE_AI_PROVIDER=anthropic    ANTHROPIC_API_KEY (Claude API, structured outputs)
//   ELISE_AI_PROVIDER=featherless  FEATHERLESS_API_KEY (OpenAI-compatible chat completions; text only)
//   ELISE_AI_MODEL                 optional model id (anthropic: claude-opus-5-5; featherless: Qwen/Qwen2.5-72B-Instruct)
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { type Schema, wireSchema } from './schema.ts'

export const PROVIDERS = ['off', 'claude-cli', 'anthropic', 'featherless'] as const
export type ProviderName = (typeof PROVIDERS)[number] | 'fake'

export type Attachment = { mime: 'application/pdf' | 'image/png' | 'image/jpeg'; data: Uint8Array }
export type ModelCall = { system: string; prompt: string; schema: Schema; attachments?: Attachment[]; maxTokens?: number }

export interface Provider {
  readonly name: ProviderName
  readonly model: string
  /** which attachments it reads natively; others are sent as extracted text, or not at all */
  readonly accepts: { pdf: boolean; image: boolean }
  /** why the provider is off (not configured, misconfigured); null when it works */
  readonly offReason: string | null
  complete(call: ModelCall, signal: AbortSignal): Promise<unknown>
}

export class ProviderError extends Error {
  readonly kind: 'refused' | 'error'
  constructor(kind: 'refused' | 'error', message: string) {
    super(message)
    this.kind = kind
  }
}

export const offProvider = (reason = 'AI belum dikonfigurasi (ELISE_AI_PROVIDER)'): Provider => ({
  name: 'off',
  model: '-',
  accepts: { pdf: false, image: false },
  offReason: reason,
  complete: () => Promise.reject(new ProviderError('error', reason)),
})

/** A provider driven by code, for tests: `answer` gets the call and returns the JSON the "model" would. */
export const fakeProvider = (
  answer: (call: ModelCall) => unknown | Promise<unknown>,
  accepts: Provider['accepts'] = { pdf: false, image: false },
): Provider => ({
  name: 'fake',
  model: 'fake',
  accepts,
  offReason: null,
  complete: async call => answer(call),
})

const base64 = (b: Uint8Array) => Buffer.from(b).toString('base64')

/** Claude API through the official SDK: structured outputs, low effort, server-side fallback on a policy refusal. */
export function anthropicProvider(opts: { apiKey: string; model?: string; baseURL?: string }): Provider {
  const client = new Anthropic({ apiKey: opts.apiKey, ...(opts.baseURL ? { baseURL: opts.baseURL } : {}), maxRetries: 1 })
  const model = opts.model ?? 'claude-opus-5-5'
  return {
    name: 'anthropic',
    model,
    accepts: { pdf: true, image: true },
    offReason: null,
    async complete(call, signal) {
      const content: Anthropic.Beta.BetaContentBlockParam[] = (call.attachments ?? []).map(a =>
        a.mime === 'application/pdf'
          ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64(a.data) } }
          : { type: 'image', source: { type: 'base64', media_type: a.mime, data: base64(a.data) } },
      )
      content.push({ type: 'text', text: call.prompt })
      const res = await client.beta.messages.create(
        {
          model,
          max_tokens: call.maxTokens ?? 4000,
          system: call.system,
          messages: [{ role: 'user', content }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: wireSchema(call.schema) } },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal },
      )
      if (res.stop_reason === 'refusal') throw new ProviderError('refused', 'model menolak permintaan')
      if (res.stop_reason === 'max_tokens') throw new ProviderError('error', 'jawaban model terpotong')
      const text = res.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
      return parseJson(text)
    },
  }
}

/**
 * The developer's own `claude` CLI login (`claude -p`), for local testing. Every built-in tool is disabled
 * (`--tools ""`), MCP servers and slash commands are off, nothing is saved, and it runs in an empty temporary
 * directory so no project instructions are read. Attachments go in as content blocks over stream-json.
 */
export function claudeCliProvider(opts: { bin?: string; model?: string } = {}): Provider {
  const bin = opts.bin ?? 'claude'
  const cwd = mkdtempSync(join(tmpdir(), 'elise-ai-cli-'))
  return {
    name: 'claude-cli',
    model: opts.model ?? 'bawaan claude-cli',
    accepts: { pdf: true, image: true },
    offReason: null,
    complete(call, signal) {
      const args = [
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--tools',
        '',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--system-prompt',
        call.system,
        '--json-schema',
        JSON.stringify(wireSchema(call.schema)),
        ...(opts.model ? ['--model', opts.model] : []),
      ]
      const content: unknown[] = (call.attachments ?? []).map(a =>
        a.mime === 'application/pdf'
          ? { type: 'document', source: { type: 'base64', media_type: a.mime, data: base64(a.data) } }
          : { type: 'image', source: { type: 'base64', media_type: a.mime, data: base64(a.data) } },
      )
      content.push({ type: 'text', text: call.prompt })
      const line = `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`
      return new Promise((resolve, reject) => {
        const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: process.env })
        let out = ''
        let err = ''
        const abort = () => child.kill('SIGTERM')
        signal.addEventListener('abort', abort, { once: true })
        child.stdout.on('data', d => (out += d))
        child.stderr.on('data', d => (err += d))
        child.on('error', e => reject(new ProviderError('error', `claude-cli tidak bisa dijalankan: ${e.message}`)))
        child.on('close', code => {
          signal.removeEventListener('abort', abort)
          if (signal.aborted) return reject(new ProviderError('error', 'waktu habis'))
          const result = out
            .split('\n')
            .filter(Boolean)
            .map(l => {
              try {
                return JSON.parse(l) as {
                  type?: string
                  is_error?: boolean
                  structured_output?: unknown
                  result?: string
                  subtype?: string
                }
              } catch {
                return null
              }
            })
            .findLast(x => x?.type === 'result')
          if (!result) return reject(new ProviderError('error', `claude-cli tanpa hasil (kode ${code}): ${err.slice(0, 200)}`))
          if (result.is_error) return reject(new ProviderError('error', `claude-cli gagal: ${result.subtype ?? ''} ${result.result ?? ''}`))
          if (result.structured_output !== undefined) return resolve(result.structured_output)
          try {
            resolve(parseJson(result.result ?? ''))
          } catch (e) {
            reject(e)
          }
        })
        child.stdin.end(line)
      })
    },
  }
}

/** Featherless (OpenAI-compatible chat completions). Text only: documents reach it as extracted text. */
export function featherlessProvider(opts: { apiKey: string; model?: string; baseURL?: string }): Provider {
  const model = opts.model ?? 'Qwen/Qwen2.5-72B-Instruct'
  const url = `${(opts.baseURL ?? 'https://api.featherless.ai/v1').replace(/\/+$/, '')}/chat/completions`
  return {
    name: 'featherless',
    model,
    accepts: { pdf: false, image: false },
    offReason: null,
    async complete(call, signal) {
      const system = `${call.system}\n\nJawab HANYA dengan satu objek JSON yang sesuai skema ini, tanpa teks lain:\n${JSON.stringify(wireSchema(call.schema))}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: call.maxTokens ?? 2000,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: call.prompt },
          ],
        }),
        signal,
      })
      if (!res.ok) throw new ProviderError('error', `featherless menjawab ${res.status}`)
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] }
      return parseJson(body.choices?.[0]?.message?.content ?? '')
    },
  }
}

/** The first JSON object in `text` (models without structured outputs sometimes wrap it in prose or fences). */
export function parseJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new ProviderError('error', 'jawaban model bukan JSON')
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new ProviderError('error', 'jawaban model bukan JSON yang sah')
  }
}

/** The provider chosen by env. Anything unset or misconfigured is `off`, with the reason, so the portal still works. */
export function providerFromEnv(env: Record<string, string | undefined> = process.env): Provider {
  const name = env.ELISE_AI_PROVIDER?.trim() || 'off'
  const model = env.ELISE_AI_MODEL?.trim() || undefined
  switch (name) {
    case 'off':
      return offProvider()
    case 'claude-cli':
      return claudeCliProvider({ bin: env.ELISE_AI_CLAUDE_BIN?.trim() || 'claude', model })
    case 'anthropic': {
      const apiKey = env.ANTHROPIC_API_KEY?.trim()
      if (!apiKey) return offProvider('ELISE_AI_PROVIDER=anthropic tetapi ANTHROPIC_API_KEY belum di-set')
      return anthropicProvider({ apiKey, model })
    }
    case 'featherless': {
      const apiKey = env.FEATHERLESS_API_KEY?.trim()
      if (!apiKey) return offProvider('ELISE_AI_PROVIDER=featherless tetapi FEATHERLESS_API_KEY belum di-set')
      return featherlessProvider({ apiKey, model })
    }
    default:
      return offProvider(`ELISE_AI_PROVIDER "${name}" tidak dikenal (pilih: ${PROVIDERS.join(', ')})`)
  }
}
