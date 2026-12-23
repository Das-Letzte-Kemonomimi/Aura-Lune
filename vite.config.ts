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
    rolldownOptions: {
      output: {
        codeSplitting: {
          // The first group that matches a module takes it.
          groups: [
            { name: 'icons-vendor', test: /node_modules[\\/]@tabler[\\/]icons-react/ },
            { name: 'react-vendor', test: /node_modules[\\/].*(?:react|scheduler)/ },
            { name: 'tauri-vendor', test: /node_modules[\\/]@tauri-apps/ },
            { name: 'vendor', test: /node_modules/ },
          ],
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

