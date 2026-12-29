import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@renderer': `${repositoryRoot}desktop/src/renderer` },
    // Desktop source brings no packages of its own here.
    dedupe: ['react', 'react-dom', 'react-markdown', 'lucide-react', 'zustand'],
  },
  build: {
    outDir: '../wwwroot',
    emptyOutDir: true,
  },
  server: {
    fs: { allow: [repositoryRoot] },
    proxy: { '/api': process.env.OBSERVATORY_API ?? 'http://127.0.0.1:5180' },
  },
})
