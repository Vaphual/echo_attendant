import { defineConfig } from '@playwright/test'
// Isolated test server: browser tests never write to the real Supabase project.
export default defineConfig({
  testDir: './tests/e2e',
  use: { baseURL: 'http://127.0.0.1:5175', headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: {
    command: 'npm run dev -- --port 5175 --strictPort --bypass-lock',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: false,
    env: { VITE_SUPABASE_URL: 'https://echo-test.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_playwright_test_only' },
  },
  fullyParallel: false,
})
