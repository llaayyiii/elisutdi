// Text with inline markup: rich(t('x.y'), { b: c => <strong>{c}</strong>, link: c => <Link href="…">{c}</Link> }).
// Tags in the message are `<name>…</name>`, not nested. Works on the server and in client components.
import { createElement, Fragment, type ReactNode } from 'react'

const TAG = /<(\w+)>(.*?)<\/\1>/gs

export function rich(text: string, tags: Record<string, (chunk: string) => ReactNode>): ReactNode {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(TAG)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    const render = tags[m[1]]
    out.push(createElement(Fragment, { key: at }, render ? render(m[2]) : m[2]))
    last = at + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
