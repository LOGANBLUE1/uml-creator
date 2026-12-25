import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { licences, offline } from './build/plugins'

export default defineConfig({
  base: './',
  plugins: [react(), licences(), offline()],
  // The compiler's loader uses dynamic import, which only module workers have.
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 4000 },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    // Building a Java program takes a second or two, and more on a busy machine.
    testTimeout: 30_000,
    setupFiles: ['tests/unit/setup.ts'],
  },
})
