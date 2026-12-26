import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

// Use the same /api URLs during development as in the compiled Go image.
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { allow: ['.', fileURLToPath(new URL('../shared', import.meta.url))] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + (process.env.OPEN_WAGON_DEMO_PORT || '8190'),
        ws: true,
      },
    },
  },
})
