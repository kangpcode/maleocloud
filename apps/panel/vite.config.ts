import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  base: '/app/',
  plugins: [vue()],
  // Pre-bundle the core singletons so HMR never produces duplicate instances.
  optimizeDeps: { include: ['vue', 'vue-router', 'pinia'] },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@maleo/ui': fileURLToPath(new URL('../../packages/ui-liquid-glass/src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    // HMR is reached through the local gateway on :3000 (see apps/gateway).
    hmr: { clientPort: 3000 },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/preview': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      '/healthz': { target: 'http://127.0.0.1:8787', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
})
