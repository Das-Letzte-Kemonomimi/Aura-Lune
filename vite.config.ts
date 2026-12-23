import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }
import { DEFAULT_AUTHOR, readReleases } from './scripts/changelog-store.mjs'
import { changelogSummaries } from './scripts/vite-plugin-changelog.mjs'

/** Byline of this version. The changelog is the single source of truth for credits. */
const root = import.meta.dirname
const author =
  readReleases(root).find(({ version }) => version === packageJson.version)?.author ?? DEFAULT_AUTHOR

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react(), changelogSummaries(root)],
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __APP_AUTHOR__: JSON.stringify(author),
  },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      ignored: ['**/src-tauri/**', '**/crates/**', '**/target/**', '**/.claude/**', '**/.agents/**'],
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('@tabler/icons-react')) {
              return 'icons-vendor'
            }
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler')) {
              return 'react-vendor'
            }
            if (id.includes('@tauri-apps')) {
              return 'tauri-vendor'
            }
            return 'vendor'
          }
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.mjs'],
    setupFiles: ['./src/test/setup.ts'],
  },
})

