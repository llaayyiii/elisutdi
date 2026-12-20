import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

const here = dirname(fileURLToPath(import.meta.url))

const config: NextConfig = {
  transpilePackages: ['@elise/chain', '@elise/credentials', '@elise/hashing', '@elise/service-auth'],
  turbopack: { root: resolve(here, '../..') },
  poweredByHeader: false,
  // the local demo links use 127.0.0.1; without this the dev server blocks its own scripts there
  allowedDevOrigins: ['127.0.0.1'],
  devIndicators: false,
  // campus documents (≤ 5 MB) are uploaded through server actions; the default limit is 1 MB
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ]
  },
}

export default config
