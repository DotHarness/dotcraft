import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { bundledScriptPlugin } from './bundledScriptPlugin'

const reactPlugin = () =>
  react({
    babel: {
      plugins: [['babel-plugin-react-compiler', { target: '19' }]]
    }
  })

export default defineConfig({
  plugins: [bundledScriptPlugin(), reactPlugin()],
  test: {
    // Tests that start real processes time out when the workers take every core.
    maxWorkers: '50%',
    projects: [
      {
        // Node environment for main-process and pure utility/store tests
        test: {
          name: 'node',
          environment: 'node',
          // Each pool type gets its own maxWorkers, so both projects share one.
          pool: 'threads',
          // Worker and child process tests outlast the default under a full parallel run.
          testTimeout: 20_000,
          hookTimeout: 20_000,
          include: [
            'src/main/**/*.test.ts',
            'scripts/**/*.test.ts',
            'src/renderer/tests/*.test.ts',
            'src/renderer/**/*.test.ts',
            'src/bundled-plugins/**/*.test.ts',
            'src/shared/**/*.test.ts'
          ],
          globals: true
        }
      },
      {
        // jsdom environment for React component tests
        plugins: [bundledScriptPlugin(), reactPlugin()],
        test: {
          name: 'browser',
          environment: 'jsdom',
          pool: 'threads',
          include: [
            'src/renderer/tests/*.test.tsx',
            'src/bundled-plugins/**/*.test.tsx'
          ],
          globals: true,
          setupFiles: ['src/renderer/tests/setup.ts']
        }
      }
    ]
  }
})
