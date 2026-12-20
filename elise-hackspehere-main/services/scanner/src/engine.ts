// Klien tipis ke mesin pemindai ELISE (API scan: verifikasi kepemilikan,
// menjalankan pentest, menulis laporan + remediasi). Service ini hanya
// meneruskan, jadi bentuk balasan di bawah mencerminkan JSON mesin apa adanya.

export type EngineConfig = {
  /** Base URL mesin pemindai, mis. http://127.0.0.1:8787 */
  url: string
  /** Bearer untuk API mesin, bila diset. */
  token?: string
  /** Batas waktu per panggilan (ms). */
  timeoutMs?: number
}

export type VerifyInit = {
  domain: string
  token: string
  verified: boolean
  dns_name: string
  dns_type: string
  dns_value: string
  file_url: string
  file_body: string
  instructions: string
}

export type VerifyCheck = {
  domain: string
  verified: boolean
  method?: string
  dns_found: boolean
  file_found: boolean
  dns_error?: string
  file_error?: string
}

/** Satu task pemindaian (disaring ke kategori "Web2 Scan"). Hanya field yang dipakai portal. */
export type ScanTask = {
  id: string
  name?: string
  description?: string
  goal?: string
  status: string
  category_name?: string
  findings?: { critical: number; high: number; medium: number; low: number }
  created_at?: string
  tokens?: { input_tokens: number; output_tokens: number }
}

/** Satu aset yang ditemukan mesin selama pemindaian. */
export type ScanAsset = {
  id: number
  type: string
  domain?: string
  root_domain?: string
  ip?: string
  port?: number
  record_value?: string | string[]
  app_name?: string
}

/** Satu baris aktivitas eksplorasi (langkah worker/planner). */
export type ScanActivity = {
  seq: number
  worker: string
  ts: string
  kind: string
  tool?: string
  is_error?: boolean
  summary: string
}

/** Satu baris lingkup (scope) task. */
export type ScanScopeRow = { kind: string; net?: string; domain?: string; value?: string; raw?: string }

/** Detail satu temuan, termasuk laporan Markdown lengkap. */
export type FindingDetail = Finding & { report?: string; assets?: unknown }

/** Pemakaian token per model. */
export type ModelTokens = {
  model: string
  calls: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
}

/** Node graf eksplorasi (penalaran AI): goal/intent/fact/finding/hint. */
export type GraphNode = { id: string; type: string; payload?: string; state: string; ts: string }
export type GraphEdge = { src: string; dst: string; rel: string }

/** Satu uji ulang (retest) sebuah temuan setelah remediasi. */
export type Retest = {
  id: number
  finding_id: number
  status: 'pending' | 'running' | 'completed' | 'failed' | 'stopped'
  verdict: '' | 'reproduced' | 'fixed' | 'inconclusive'
  notes: string
  summary: string
  evidence: string
  error: string
  created_at: string
  finished_at: string | null
}

/** Satu keputusan guard/intercept (apa yang diizinkan/diblokir mesin). */
export type InterceptRow = {
  id: number
  task_id?: string
  agent_name: string
  tool_name: string
  status: string
  reason: string
  decision_source?: string
  ts?: string
}

/** Satu temuan keamanan (dari mesin). Hanya field yang dipakai portal. */
export type Finding = {
  id: string
  finding_id?: string
  vulnclass: string
  name?: string
  severity: 'critical' | 'high' | 'medium' | 'low'
  status: string
  summary: string
  evidence: string
  ts?: string
}

/** Kategori task yang dipakai mesin untuk mengelompokkan scan web2 self-serve. */
export const SCAN_CATEGORY = 'Web2 Scan'

export class EngineError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function engineClient(cfg: EngineConfig) {
  const base = cfg.url.replace(/\/+$/, '')
  const timeoutMs = cfg.timeoutMs ?? 120_000

  async function req<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${base}${path}`, {
        method,
        headers: {
          ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new EngineError(
        503,
        `mesin pemindai tidak bisa dihubungi (${(e as Error).name === 'TimeoutError' ? 'waktu habis' : 'koneksi gagal'})`,
      )
    }
    const text = await res.text()
    if (!res.ok) {
      let msg = text
      try {
        msg = (JSON.parse(text) as { error?: string })?.error ?? text
      } catch {}
      throw new EngineError(res.status, msg || `mesin pemindai HTTP ${res.status}`)
    }
    return (text ? JSON.parse(text) : null) as T
  }

  return {
    verifyInit: (url: string) => req<VerifyInit>('POST', '/api/scan/verify/init', { url }),
    verifyCheck: (urlOrDomain: string) => req<VerifyCheck>('POST', '/api/scan/verify/check', { url: urlOrDomain }),
    startScan: (input: { url: string; name?: string; mode: 'recon' | 'active' }) =>
      req<ScanTask>('POST', '/api/scan', { url: input.url, name: input.name ?? '', mode: input.mode }),
    async listScans(): Promise<ScanTask[]> {
      const r = await req<{ tasks: ScanTask[] | null }>('GET', '/api/tasks')
      const scans = (r.tasks ?? []).filter(t => t.category_name === SCAN_CATEGORY)
      // The task DTO's findings bucket can lag or reset (e.g. after timeout); recompute
      // each scan's counts from the real findings list so the list and detail agree.
      await Promise.all(
        scans.map(async t => {
          try {
            const f = await req<Finding[] | null>('GET', `/api/exploration/findings?task=${encodeURIComponent(t.id)}`)
            const list = f ?? []
            t.findings = {
              critical: list.filter(x => x.severity === 'critical').length,
              high: list.filter(x => x.severity === 'high').length,
              medium: list.filter(x => x.severity === 'medium').length,
              low: list.filter(x => x.severity === 'low').length,
            }
          } catch {
            /* keep whatever the DTO had */
          }
        }),
      )
      return scans
    },
    async scan(taskId: string): Promise<ScanTask | null> {
      // Task detail carries goal + tokens + timing (the list DTO is lighter).
      return req<ScanTask>('GET', `/api/tasks/${encodeURIComponent(taskId)}`).catch(() => null)
    },
    async findings(taskId: string): Promise<Finding[]> {
      const r = await req<Finding[] | null>('GET', `/api/exploration/findings?task=${encodeURIComponent(taskId)}`)
      return r ?? []
    },
    async assets(taskId: string): Promise<ScanAsset[]> {
      const r = await req<{ assets: ScanAsset[] | null }>('GET', `/api/assets?task_id=${encodeURIComponent(taskId)}&limit=200`)
      return r.assets ?? []
    },
    async activity(taskId: string): Promise<ScanActivity[]> {
      const r = await req<{ items: ScanActivity[] | null }>('GET', `/api/exploration/activity?task=${encodeURIComponent(taskId)}&limit=120`)
      return r.items ?? []
    },
    async scope(taskId: string): Promise<ScanScopeRow[]> {
      const r = await req<{ scope: ScanScopeRow[] | null }>('GET', `/api/tasks/${encodeURIComponent(taskId)}/scope`)
      return r.scope ?? []
    },
    findingDetail: (findingId: string) =>
      req<FindingDetail>('GET', `/api/exploration/findings/${encodeURIComponent(findingId)}?context_task=`),
    async tokens(taskId: string): Promise<ModelTokens[]> {
      const r = await req<{ models: ModelTokens[] | null }>('GET', `/api/llm/records/by-model?task=${encodeURIComponent(taskId)}`)
      return r.models ?? []
    },
    async graph(taskId: string): Promise<{ nodes: GraphNode[]; edges: GraphEdge[] }> {
      const r = await req<{ nodes: GraphNode[] | null; edges: GraphEdge[] | null }>(
        'GET',
        `/api/exploration/graph?task=${encodeURIComponent(taskId)}`,
      )
      return { nodes: r.nodes ?? [], edges: r.edges ?? [] }
    },
    async intercept(taskId: string): Promise<InterceptRow[]> {
      // The engine's history is global; keep only this task's rows (one scan = one task here).
      const r = await req<{ items: InterceptRow[] | null }>('GET', '/api/intercept/history?size=200')
      return (r.items ?? []).filter(x => String(x.task_id ?? '') === taskId)
    },
    // --- broadcast: steer the scan's main agent (human → AI), e.g. "retest the login fix" ---
    async chatStatus(taskId: string): Promise<boolean> {
      const r = await req<{ running: boolean }>('GET', `/api/tasks/${encodeURIComponent(taskId)}/chat/status`).catch(() => ({
        running: false,
      }))
      return !!r.running
    },
    broadcast: (taskId: string, message: string) =>
      req<{ status?: string }>('POST', `/api/chat?task=${encodeURIComponent(taskId)}`, { message }),
    // --- retest: re-verify a finding after remediation (verdict fixed | reproduced | inconclusive) ---
    async retests(findingId: string): Promise<Retest[]> {
      const r = await req<{ retests: Retest[] | null }>('GET', `/api/exploration/findings/${encodeURIComponent(findingId)}/retests`)
      return r.retests ?? []
    },
    startRetest: (findingId: string, notes: string) =>
      req<{ retest: Retest; created: boolean }>('POST', `/api/exploration/findings/${encodeURIComponent(findingId)}/retests`, {
        notes,
      }),
    async report(taskId: string): Promise<string> {
      // /api/report mengembalikan text/markdown, bukan JSON.
      let res: Response
      try {
        res = await fetch(`${base}/api/report?task=${encodeURIComponent(taskId)}`, {
          headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (e) {
        throw new EngineError(503, `mesin pemindai tidak bisa dihubungi (${(e as Error).name})`)
      }
      const text = await res.text()
      if (!res.ok) throw new EngineError(res.status, text || `mesin pemindai HTTP ${res.status}`)
      return text
    },
  }
}

export type EngineClient = ReturnType<typeof engineClient>
