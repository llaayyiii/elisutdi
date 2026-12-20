// A plain static file server (directory → index.html), like any static host, plus optional in-memory files
// (e.g. a config.json generated for the chains of this run).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

export type StaticServer = { url: string; close: () => Promise<void> }

export async function serveStatic(dir: string, opts: { port: number; files?: Record<string, string> }): Promise<StaticServer> {
  const root = resolve(dir)
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    const extra = opts.files?.[path]
    if (extra !== undefined)
      return void res
        .writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
        .end(extra)
    let file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) return void res.writeHead(403).end()
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith('/')) return void res.writeHead(301, { location: `${path}/` }).end()
      file = join(file, 'index.html')
    }
    if (!existsSync(file)) return void res.writeHead(404).end('tidak ada')
    res
      .writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
      .end(readFileSync(file))
  })
  await new Promise<void>((r, reject) => {
    server.once('error', reject)
    server.listen(opts.port, '127.0.0.1', r)
  })
  return {
    url: `http://127.0.0.1:${opts.port}`,
    close: () =>
      new Promise<void>(r => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  }
}
