import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cssLayer } from './vite/cssLayer.ts'

const host = process.env.TAURI_DEV_HOST

// Vite options tailored for Tauri: fixed port, don't clear Rust output, don't watch src-tauri.
export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  // Tinkr's CSS goes in a cascade layer, so themes and plugins can restyle it.
  css: { postcss: { plugins: [cssLayer()] } },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**', '**/sidecar/**', '**/spikes/**'] },
  },
})
