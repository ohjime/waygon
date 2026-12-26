import { defineConfig } from 'vite'

// Use the same /api URLs during development as in the compiled Go image.
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { allow: ['.'] },
    proxy: {
      '^/(api|auth)/': {
        target: 'http://127.0.0.1:' + (process.env.WAYGON_LOCAL_PORT || '8190'),
        ws: true,
      },
    },
  },
})
