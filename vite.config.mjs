import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './',
  build: { outDir: 'dist/client', target: 'es2022', chunkSizeWarningLimit: 700 },
  server: {
    host: '127.0.0.1',
    allowedHosts: ['terminal.local'],
    proxy: {
      '/live': { target: 'ws://127.0.0.1:16483', ws: true },
      '/assets/accounts-v1.txt': { target: 'http://127.0.0.1:16483' },
    },
  },
  plugins: [react()],
})
