import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const windowsChrome = existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')
export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 90000,
  use: {
    actionTimeout: 10000,
    baseURL: 'http://localhost:5173',
    channel: windowsChrome ? 'chrome' : undefined,
    viewport: { width: 1366, height: 800 },
  },
  webServer: {
    command: 'pnpm run dev --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
  },
})
