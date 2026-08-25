import { defineConfig, devices } from '@playwright/test'

/**
 * Playwright config — runs the Vite dev server with the E2E=1 flag so
 * the shell-plugin alias maps to e2e/shell-mock.ts (no Tauri runtime).
 *
 * E2E=1 is the single signal the e2e shell mock uses; production /
 * `pnpm tauri dev` is unaffected because E2E is unset there.
 *
 * Port 5179 is intentional — Vite's dev port 5173 is the Tauri dev
 * convention and a sibling `pnpm dev` may be running concurrently;
 * the e2e server uses a separate port to avoid clobbering it.
 */
const PORT = 5179
const BASE = `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE,
    trace: 'retain-on-failure',
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // Pass E2E=1 to vite so the shell-plugin mock is wired up.
    command: `E2E=1 pnpm exec vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: BASE,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})