import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { globSync, readFileSync } from 'node:fs'
import { configDefaults, defineConfig } from 'vitest/config'
import packageJson from './package.json' with { type: 'json' }
import { DEFAULT_AUTHOR, readReleases } from './scripts/changelog-store.mjs'
import { changelogSummaries } from './scripts/vite-plugin-changelog.mjs'

/** Byline of this version. The changelog is the single source of truth for credits. */
const root = import.meta.dirname
const author =
  readReleases(root).find(({ version }) => version === packageJson.version)?.author ?? DEFAULT_AUTHOR

const TEST_FILES = ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/**/*.test.mjs']

/** Test files that start with `// @vitest-environment node`: they need no browser. */
const nodeTests = process.env.VITEST
  ? globSync(TEST_FILES, { cwd: root })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => readFileSync(`${root}/${file}`, 'utf8').startsWith('// @vitest-environment node'))
  : []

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
    setupFiles: ['./src/test/setup.ts'],
    // Every test file runs in exactly one of these; both give each file its own globals and modules.
    projects: [
      { extends: true, test: { name: 'node', environment: 'node', include: nodeTests } },
      {
        extends: true,
        test: {
          name: 'dom',
          // One jsdom per worker instead of one per file, which took half of the run. Code that
          // calculates a lot is about ten times slower in this pool: mark such a test as `node`.
          pool: 'vmForks',
          include: TEST_FILES,
          exclude: [...configDefaults.exclude, ...nodeTests],
        },
      },
    ],
  },
})

