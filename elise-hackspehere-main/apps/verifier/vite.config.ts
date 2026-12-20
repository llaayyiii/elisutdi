import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const page = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        beranda: page('./index.html'),
        nilai: page('./nilai/index.html'),
        ijazah: page('./ijazah/index.html'),
        dokumen: page('./dokumen/index.html'),
        kwitansi: page('./kwitansi/index.html'),
        ktm: page('./ktm/index.html'),
      },
    },
  },
})
