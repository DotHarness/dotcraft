import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import pkg from './package.json'
import { bundledScriptPlugin } from './bundledScriptPlugin'
import { vscodeIconsSubsetPlugin } from './vscodeIconsSubsetPlugin'

const reactPlugin = () =>
  react({
    babel: {
      plugins: [['babel-plugin-react-compiler', { target: '19' }]]
    }
  })

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@dotcraft/sdk'] })],
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          voiceWorker: resolve('src/main/voice/voiceWorkerProcess.ts'),
          nodeReplWorker: resolve('src/main/repl/nodeReplWorkerProcess.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@dotcraft/sdk'] })],
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          pet: resolve('src/preload/pet.ts'),
          computerUse: resolve('src/preload/computerUse.ts')
        }
      }
    }
  },
  renderer: {
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version)
    },
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer'),
        '@': resolve('src/renderer')
      }
    },
    build: {
      minify: 'esbuild',
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          pet: resolve('src/renderer/pet.html'),
          computerUse: resolve('src/renderer/computer-use.html')
        }
      }
    },
    // The highlight worker lazily imports one grammar module per language,
    // so its bundle is code-split. IIFE workers cannot be, and are the default.
    worker: {
      format: 'es'
    },
    plugins: [vscodeIconsSubsetPlugin(), bundledScriptPlugin(), reactPlugin(), tailwindcss({ optimize: false })]
  }
})
