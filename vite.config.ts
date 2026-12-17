import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cssLayer } from './vite/cssLayer.ts'

// The page is served on a fixed port, which Electron (electron/scripts/dev.ts) is pointed at.
export default defineConfig({
  plugins: [vue()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  // Tinkr's CSS goes in a cascade layer, so themes and plugins can restyle it.
  css: { postcss: { plugins: [cssLayer()] } },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: false,
    // Cross-origin isolation, as the built app's page has (electron/src/isolation.cjs): WebAssembly may use several threads.
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' },
    watch: { ignored: ['**/electron/**', '**/sidecar/**'] },
  },
})
