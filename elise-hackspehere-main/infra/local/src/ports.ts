// Loopback ports for local chains and services. Some ports belong to other projects on the dev machine and are
// never bound, even when they happen to be free.
import { createServer } from 'node:net'

export const RESERVED: ReadonlySet<number> = new Set([3000, 3100, 4000, 5174, 8546, 8577, 18545, 18546])

/** True when nothing listens on 127.0.0.1:`port` and the port is not reserved. */
export function portFree(port: number): Promise<boolean> {
  if (RESERVED.has(port)) return Promise.resolve(false)
  return new Promise(resolve => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })
}

/** A free port picked by the OS, never a reserved one and never one in `taken`. */
export async function freePort(taken: ReadonlySet<number> = new Set()): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolve, reject) => {
      const s = createServer()
      s.once('error', reject)
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
    if (!RESERVED.has(port) && !taken.has(port)) return port
  }
}

/** `preferred` when it is free, otherwise any free port. Picked ports are added to `taken`. */
export async function pickPort(preferred: number | undefined, taken: Set<number>): Promise<number> {
  const port = preferred !== undefined && !taken.has(preferred) && (await portFree(preferred)) ? preferred : await freePort(taken)
  taken.add(port)
  return port
}
