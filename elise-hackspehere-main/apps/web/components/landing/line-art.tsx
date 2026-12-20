import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type ArtKind = 'merkle' | 'dual' | 'seal' | 'proof' | 'chain' | 'scan' | 'flow' | 'id'

const bus = (y: number, x1: number, x2: number, n = 3, gap = 4) =>
  Array.from({ length: n }, (_, i) => y + i * gap).map(row => <path key={`${x1}-${row}`} d={`M${x1} ${row}H${x2}`} />)

const ART: Record<ArtKind, ReactNode> = {
  merkle: (
    <>
      {[20, 60, 100, 140].map(x => (
        <rect key={x} x={x} y={92} width={16} height={16} />
      ))}
      <path d="M28 92V78h40v14M108 92V78h40v14M48 78V60h80v18M88 60V36" />
      <rect x={78} y={18} width={20} height={18} />
      {bus(23, 98, 200)}
    </>
  ),
  dual: (
    <>
      {[0, 4, 8, 12].map(d => (
        <path key={`a${d}`} d={`M0 ${20 + d}h60a10 10 0 0 1 10 10v20a10 10 0 0 0 10 10h20`} />
      ))}
      {[0, 4, 8, 12].map(d => (
        <path key={`b${d}`} d={`M0 ${88 + d}h60a10 10 0 0 0 10-10v-10a10 10 0 0 1 10-10h20`} />
      ))}
      <rect x={100} y={50} width={28} height={28} />
      {bus(60, 128, 200)}
    </>
  ),
  seal: (
    <>
      {[0, 6, 12].map(d => (
        <circle key={d} cx={100} cy={56} r={40 - d} />
      ))}
      <path d="m86 57 9 9 19-21" />
      {bus(30, 0, 60, 2)}
      {bus(84, 140, 200, 2)}
    </>
  ),
  proof: (
    <>
      {[0, 6, 12, 18, 24, 30].map(d => (
        <rect key={d} x={70 + d} y={14 + d} width={88 - 2 * d} height={88 - 2 * d} />
      ))}
      {bus(54, 0, 70)}
    </>
  ),
  chain: (
    <>
      {[10, 60, 110, 160].map(x => (
        <rect key={x} x={x} y={44} width={30} height={30} />
      ))}
      {[40, 90, 140].map(x => (
        <path key={x} d={`M${x} 55h20M${x} 63h20`} />
      ))}
      <path d="M25 44V20h150v24" opacity={0.5} />
    </>
  ),
  scan: (
    <>
      {[20, 50, 80].map(x => (
        <rect key={x} x={x} y={70} width={24} height={24} />
      ))}
      <path d="M44 82h6M74 82h6M104 82h36V40h20" />
      <rect x={160} y={28} width={24} height={24} />
      {bus(20, 120, 200, 2)}
    </>
  ),
  flow: (
    <>
      {[18, 46, 74].map(y => (
        <rect key={y} x={14} y={y} width={22} height={18} />
      ))}
      <path d="M36 27h40a8 8 0 0 1 8 8v16M36 55h48M36 83h40a8 8 0 0 0 8-8V63" />
      <rect x={84} y={44} width={30} height={30} />
      <path d="M114 52h50M114 66h20" />
      <rect x={164} y={44} width={22} height={18} />
      <path d="M134 66l8 8m0-8-8 8" opacity={0.7} />
    </>
  ),
  id: (
    <>
      <rect x={50} y={20} width={100} height={80} />
      <circle cx={80} cy={52} r={12} />
      <path d="M64 84a16 16 0 0 1 32 0M110 46h28M110 56h28M110 66h18" />
      {bus(58, 150, 200)}
    </>
  ),
}

/** Thin line drawings for the cobalt cards, one per idea. */
export function LineArt({ kind, className }: { kind: ArtKind; className?: string }) {
  return (
    <svg viewBox="0 0 200 120" className={cn('text-white/80', className)} aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth={1} vectorEffect="non-scaling-stroke">
        {ART[kind]}
      </g>
    </svg>
  )
}
