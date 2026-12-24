import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
export default defineConfig({
  root: fileURLToPath(new URL('web/', import.meta.url)),
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900, rollupOptions: { input: { main: fileURLToPath(new URL('web/index.html', import.meta.url)), desk: fileURLToPath(new URL('web/desk.html', import.meta.url)) } } },
  server: { proxy: { '/api': 'http://127.0.0.1:4173' } },
})
