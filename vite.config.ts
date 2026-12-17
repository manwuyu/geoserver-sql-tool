import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  clearScreen: false,
  server: { strictPort: true, port: 1420 },
  test: mode === 'test' ? {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: true,
  } : undefined,
}))
