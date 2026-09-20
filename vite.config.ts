import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

/**
 * E2E-only alias: when running under Playwright (process.env.E2E === '1')
 * every import of `@tauri-apps/plugin-shell` resolves to a browser
 * shim that records the requested URL on `window.__shellOpenCalls`
 * instead of invoking the Tauri IPC bridge (which doesn't exist in
 * a plain Chromium tab).
 *
 * Outside E2E the real plugin is used, so `pnpm tauri dev` is unaffected.
 */
const shellMock = path.resolve(import.meta.dirname, 'e2e/shell-mock.ts')

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: process.env.E2E === '1'
      ? [
          { find: '@tauri-apps/plugin-shell', replacement: shellMock },
          // `openBrowserLogin` calls `invoke('start_login_handoff')`
          // before `open(url)`. The real invoke needs the Tauri runtime
          // (not present under Playwright); this mock returns a fixed
          // port so the URL suffix is deterministic and the existing
          // assertions still match.
          { find: '@tauri-apps/api/core', replacement: path.resolve(import.meta.dirname, 'e2e/core-mock.ts') },
          { find: '@', replacement: path.resolve(import.meta.dirname, './src') },
        ]
      : { '@': path.resolve(import.meta.dirname, './src') },
  },
  // Tauri expects a fixed port; HMR over its own protocol
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    hmr: { protocol: 'ws', host: '127.0.0.1', port: 5174 },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: {
    target: 'esnext',
    minify: 'esbuild',
    sourcemap: false,
  },
})