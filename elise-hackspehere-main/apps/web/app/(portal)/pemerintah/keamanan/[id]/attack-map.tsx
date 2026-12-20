'use client'
import {
  Background,
  BackgroundVariant,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useTheme } from 'next-themes'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import type { T } from '@/lib/i18n'
import { useI18n } from '@/lib/i18n/client'
import type { ScanGraphEdge, ScanGraphNode } from '@/lib/services'
import { useScanFormat } from './ui'

type Tone = 'bad' | 'warn' | 'info' | 'outline' | 'ok'

const NODE_TONE = { goal: 'info', intent: 'ok', fact: 'outline', finding: 'bad', hint: 'warn' } as const satisfies Record<string, Tone>
const STATE_TONE = {
  met: 'ok',
  open: 'outline',
  abandoned: 'warn',
  running: 'info',
  done: 'ok',
  blocked: 'warn',
  exhausted: 'outline',
  stopped: 'outline',
  confirmed: 'bad',
  dismissed: 'outline',
  active: 'info',
  consumed: 'outline',
  origin: 'outline',
} as const satisfies Record<string, Tone>

/** A node type's label and tone; a type the engine adds later shows as sent. */
function nodeMeta(t: T, type: string): { label: string; tone: Tone } {
  return type in NODE_TONE
    ? { label: t(`pemerintah.scan.graph.type.${type as keyof typeof NODE_TONE}`), tone: NODE_TONE[type as keyof typeof NODE_TONE] }
    : { label: type, tone: 'outline' }
}
function nodeState(t: T, state: string): { label: string; tone: Tone } {
  return state in STATE_TONE
    ? { label: t(`pemerintah.scan.graph.state.${state as keyof typeof STATE_TONE}`), tone: STATE_TONE[state as keyof typeof STATE_TONE] }
    : { label: state, tone: 'outline' }
}
const ACCENT: Record<Tone, string> = {
  info: 'border-l-info-foreground',
  ok: 'border-l-ok-foreground',
  bad: 'border-l-bad-foreground',
  warn: 'border-l-warn-foreground',
  outline: 'border-l-border',
}
const DOT: Record<Tone, string> = {
  info: 'bg-info-foreground',
  ok: 'bg-ok-foreground',
  bad: 'bg-bad-foreground',
  warn: 'bg-warn-foreground',
  outline: 'bg-muted-foreground/50',
}
function nodeSummary(payload?: string): string {
  if (!payload) return ''
  let s = ''
  try {
    const p = JSON.parse(payload) as { summary?: string; text?: string; description?: string }
    s = p.summary || p.text || p.description || ''
  } catch {
    s = payload
  }
  return s
    .replace(/\s*with request\+?response evidence[^.]*\.?\s*$/i, '')
    .replace(/\s*,?\s*(severity|and remediation)[^.]*\.?\s*$/i, '')
    .trim()
}

type NodeData = { node: ScanGraphNode; summary: string; accent: string; dot: string; stateLabel: string }

function ExplNode({ data }: NodeProps<Node<NodeData>>) {
  const { t } = useI18n()
  return (
    <>
      <Handle type="target" position={Position.Left} style={{ background: 'var(--border)', width: 6, height: 6, border: 'none' }} />
      <div
        className={`w-[220px] cursor-pointer rounded-lg border border-l-[3px] bg-card px-2.5 py-2 shadow-xs transition-shadow hover:shadow-md ${data.accent}`}
      >
        <div className="line-clamp-2 text-[12px] leading-snug text-foreground">
          {data.summary || <span className="text-muted-foreground">{t('pemerintah.scan.graph.noSummary')}</span>}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={`size-1.5 rounded-full ${data.dot}`} />
          {data.stateLabel}
        </div>
      </div>
      <Handle type="source" position={Position.Right} style={{ background: 'var(--border)', width: 6, height: 6, border: 'none' }} />
    </>
  )
}

const nodeTypes = { expl: ExplNode }
const ORDER = ['goal', 'intent', 'fact', 'finding', 'hint']
const COL_W = 300
const ROW_H = 92

/**
 * Left-to-right layout: a node's column is its depth from the roots (ignoring "proves"
 * back-links from a finding to the goal it satisfies), split by node type so goals,
 * plans and facts at the same depth sit in their own columns. Columns are centred
 * vertically so edges stay short.
 */
function layout(nodes: ScanGraphNode[], edges: ScanGraphEdge[]) {
  const ids = new Set(nodes.map(n => n.id))
  const fwd = edges.filter(e => e.rel !== 'proves' && ids.has(e.src) && ids.has(e.dst) && e.src !== e.dst)
  const depth = new Map<string, number>()
  const incoming = new Map<string, number>()
  for (const n of nodes) incoming.set(n.id, 0)
  for (const e of fwd) incoming.set(e.dst, (incoming.get(e.dst) ?? 0) + 1)
  const queue = nodes.filter(n => !incoming.get(n.id)).map(n => n.id)
  for (const id of queue) depth.set(id, 0)
  // Longest-path depth over a DAG (Kahn); anything left in a cycle keeps depth 0.
  const left = new Map(incoming)
  while (queue.length) {
    const id = queue.shift() as string
    for (const e of fwd) {
      if (e.src !== id) continue
      depth.set(e.dst, Math.max(depth.get(e.dst) ?? 0, (depth.get(id) ?? 0) + 1))
      const r = (left.get(e.dst) ?? 1) - 1
      left.set(e.dst, r)
      if (r === 0) queue.push(e.dst)
    }
  }
  const rank = (t: string) => (ORDER.includes(t) ? ORDER.indexOf(t) : ORDER.length)
  const colKey = (n: ScanGraphNode) => (depth.get(n.id) ?? 0) * 10 + rank(n.type)
  const keys = [...new Set(nodes.map(colKey))].sort((a, b) => a - b)
  const pos = new Map<string, { x: number; y: number }>()
  for (const [ci, k] of keys.entries()) {
    const col = nodes.filter(n => colKey(n) === k)
    for (const [ri, n] of col.entries()) pos.set(n.id, { x: ci * COL_W, y: (ri - (col.length - 1) / 2) * ROW_H })
  }
  return pos
}

export function AttackMap({ nodes, edges }: { nodes: ScanGraphNode[]; edges: ScanGraphEdge[] }) {
  const { t } = useI18n()
  const fmt = useScanFormat()
  const { resolvedTheme } = useTheme()
  const [selected, setSelected] = useState<ScanGraphNode | null>(null)

  const { rfNodes, rfEdges } = useMemo(() => {
    const pos = layout(nodes, edges)
    const rfNodes: Node<NodeData>[] = nodes.flatMap(n => {
      const position = pos.get(n.id)
      if (!position) return []
      const meta = nodeMeta(t, n.type)
      const st = nodeState(t, n.state)
      return [
        {
          id: n.id,
          type: 'expl',
          position,
          data: { node: n, summary: nodeSummary(n.payload), accent: ACCENT[meta.tone], dot: DOT[st.tone], stateLabel: st.label },
        },
      ]
    })
    const ids = new Set(nodes.map(n => n.id))
    const rfEdges: Edge[] = edges
      .filter(e => ids.has(e.src) && ids.has(e.dst))
      .map(e => ({
        id: `${e.src}-${e.dst}-${e.rel}`,
        source: e.src,
        target: e.dst,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: 'var(--muted-foreground)' },
        style: { stroke: 'var(--muted-foreground)', strokeOpacity: 0.45, strokeWidth: 1.25 },
      }))
    return { rfNodes, rfEdges }
  }, [nodes, edges, t])

  const sel = selected
  const meta = sel ? nodeMeta(t, sel.type) : null
  const st = sel ? nodeState(t, sel.state) : null

  const present = ORDER.filter(k => nodes.some(n => n.type === k))

  return (
    <div className="flex h-full min-h-[460px] flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px]" aria-label={t('pemerintah.scan.graph.legend')}>
          {present.map(k => {
            const m = nodeMeta(t, k)
            return (
              <li key={k} className="flex items-center gap-1.5">
                <span className={`h-3 w-1 rounded-full ${DOT[m.tone]}`} aria-hidden />
                <span className="font-medium">{m.label}</span>
                <span className="text-muted-foreground tabular-nums">{nodes.filter(n => n.type === k).length}</span>
              </li>
            )
          })}
        </ul>
        <p className="text-[12px] text-muted-foreground">{t('pemerintah.scan.graph.help')}</p>
      </div>
      <div className="relative min-h-0 w-full flex-1 overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => setSelected((node.data as NodeData).node)}
          fitView
          fitViewOptions={{ padding: 0.12, minZoom: 0.5, maxZoom: 1 }}
          minZoom={0.2}
          proOptions={{ hideAttribution: true }}
          colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
          style={{ background: 'transparent' }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--border)" />
          <Controls
            showInteractive={false}
            position="bottom-right"
            className="overflow-hidden rounded-lg !shadow-sm ring-1 ring-foreground/10"
            aria-label={t('pemerintah.scan.graph.zoom')}
          />
        </ReactFlow>
      </div>

      <Sheet open={sel !== null} onOpenChange={o => !o && setSelected(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto p-6 sm:max-w-md">
          {sel && meta && st && (
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Badge tone={meta.tone}>{meta.label}</Badge>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <SheetTitle className="pr-6 leading-snug break-words">{nodeSummary(sel.payload) || meta.label}</SheetTitle>
                <SheetDescription>{t('pemerintah.scan.graph.node', { id: sel.id })}</SheetDescription>
              </div>
              <Detail label={t('pemerintah.scan.graph.typeLabel')} value={meta.label} />
              <Detail label={t('common.word.status')} value={st.label} />
              {sel.ts && <Detail label={t('common.word.time')} value={fmt.dateTime(sel.ts)} />}
              <Connected id={sel.id} nodes={nodes} edges={edges} onPick={setSelected} />
              <div>
                <div className="mb-1 text-[12px] font-medium text-muted-foreground">{t('pemerintah.scan.graph.raw')}</div>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-[11px]">
                  {pretty(sel.payload)}
                </pre>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b pb-2 text-[13px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{value}</span>
    </div>
  )
}

function Connected({
  id,
  nodes,
  edges,
  onPick,
}: {
  id: string
  nodes: ScanGraphNode[]
  edges: ScanGraphEdge[]
  onPick: (n: ScanGraphNode) => void
}) {
  const { t } = useI18n()
  const byId = new Map(nodes.map(n => [n.id, n]))
  const out = edges
    .filter(e => e.src === id)
    .map(e => byId.get(e.dst))
    .filter((n): n is ScanGraphNode => !!n)
  const inc = edges
    .filter(e => e.dst === id)
    .map(e => byId.get(e.src))
    .filter((n): n is ScanGraphNode => !!n)
  if (out.length === 0 && inc.length === 0) return null
  const row = (n: ScanGraphNode) => {
    const m = nodeMeta(t, n.type)
    return (
      <button
        key={n.id}
        type="button"
        onClick={() => onPick(n)}
        className="flex w-full items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-left text-[12px] transition-colors hover:border-ring"
      >
        <Badge tone={m.tone}>{m.label}</Badge>
        <span className="line-clamp-1 flex-1">{nodeSummary(n.payload) || m.label}</span>
      </button>
    )
  }
  return (
    <div className="space-y-2">
      {inc.length > 0 && (
        <div className="space-y-1">
          <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.scan.graph.from')}</div>
          {inc.map(row)}
        </div>
      )}
      {out.length > 0 && (
        <div className="space-y-1">
          <div className="text-[12px] font-medium text-muted-foreground">{t('pemerintah.scan.graph.leadsTo')}</div>
          {out.map(row)}
        </div>
      )}
    </div>
  )
}

function pretty(payload?: string): string {
  if (!payload) return '—'
  try {
    return JSON.stringify(JSON.parse(payload), null, 2)
  } catch {
    return payload
  }
}
