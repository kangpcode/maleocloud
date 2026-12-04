import { defineConfig } from 'astro/config'

export default defineConfig({
  site: 'https://maleocloud.id',
  output: 'static',
  compressHTML: true,
  build: {
    inlineStylesheets: 'auto',
  },
  server: {
    port: 4321,
    host: true,
  },
  vite: {
    server: {
      // Only the preview hostname this VM was assigned, never a blanket allowlist.
      allowedHosts: [...(process.env.MALEO_PREVIEW_HOST ? [process.env.MALEO_PREVIEW_HOST] : []), 'localhost', '127.0.0.1'],
      proxy: {
        '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false },
      },
    },
  },
})
