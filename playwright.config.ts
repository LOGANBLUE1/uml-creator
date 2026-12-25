import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/ui',
  fullyParallel: true,
  reporter: 'list',
  projects: [
    { name: 'ui', testIgnore: /speed/ },
    { name: 'speed', testMatch: /speed/, dependencies: ['ui'], fullyParallel: false },
  ],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    // Set CHROME_PATH to use a browser you already have instead of Playwright's own.
    launchOptions: { executablePath: process.env.CHROME_PATH || undefined },
  },
  webServer: { command: 'npm run build && npm run preview -- --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true, timeout: 120_000 },
})
