import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { bundledScriptPlugin } from '../../desktop/bundledScriptPlugin'
import { vscodeIconsSubsetPlugin } from '../../desktop/vscodeIconsSubsetPlugin'

const desktopRenderer = resolve(__dirname, '../../desktop/src/renderer')
const sdkSource = resolve(__dirname, '../../sdk/typescript/src')
const avatarSource = resolve(__dirname, '../../sdk/typescript/packages/avatar/src')
const repoRoot = resolve(__dirname, '../..')

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify('web-demo')
  },
  resolve: {
    alias: [
      // Keep desktop-only viewer dependencies out of the web demo.
      { find: /^.*\/detail\/ViewerTab$/, replacement: resolve(__dirname, 'src/stubs/ViewerTab.tsx') },
      { find: '@dotcraft/avatar', replacement: avatarSource },
      { find: '@dotcraft/sdk', replacement: sdkSource },
      { find: '@renderer', replacement: desktopRenderer },
      { find: '@', replacement: desktopRenderer }
    ],
    // Prevent Desktop's node_modules from supplying shared runtime instances.
    dedupe: [
      'react',
      'react-dom',
      'zustand',
      'js-yaml',
      'highlight.js',
      'lucide-react',
      '@iconify/react',
      '@iconify-json/vscode-icons',
      '@modelcontextprotocol/ext-apps',
      '@modelcontextprotocol/sdk',
      'zod',
      'react-markdown',
      'mdast-util-from-markdown',
      'mdast-util-to-string',
      'remark-gfm',
      'mdast-util-math',
      'micromark-factory-space',
      'micromark-util-character',
      'rehype-katex',
      'katex',
      'rehype-highlight',
      'shiki',
      '@shikijs/themes',
      'diff',
      'dompurify',
      'emojibase-data',
      'mermaid',
      '@dnd-kit/core',
      '@dnd-kit/sortable',
      '@dnd-kit/utilities',
      'recharts',
      'react-colorful',
      'uqr',
      'sucrase'
    ]
  },
  plugins: [vscodeIconsSubsetPlugin(), bundledScriptPlugin(), react(), tailwindcss()],
  server: {
    fs: {
      allow: [repoRoot]
    }
  },
  build: {
    outDir: resolve(__dirname, '../public/demo'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        showcase: resolve(__dirname, 'showcase.html')
      }
    }
  }
})
