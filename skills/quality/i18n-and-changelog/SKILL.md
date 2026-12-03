---
name: i18n-and-changelog
description: Synchronize UI translations across all eleven Aura-Lune locales (`en`, `pl`, `de`, `fi`, `la`, `es`, `pt-BR`, `fr`, `ru`, `ja`, `zh-CN`) and record listener-facing dev changelog entries in `src/data/changelog.json`. Use when adding or modifying UI text, placeholders, or user-visible features/fixes on `dev`.
---

# i18n Dictionaries & Dev Changelog Workflow

## 1. UI Localization (`src/locales/*.json`)

1. Add or rename keys identically across **all 11** dictionaries (`en`, `pl`, `de`, `fi`, `la`, `es`, `pt-BR`, `fr`, `ru`, `ja`, `zh-CN` in `src/locales/*.json`). `en.json` defines the TypeScript `Translations` type, and `supportedLanguages` in `src/i18n.ts` is the single registry.
2. Use `fmt(template, ...args)` from `src/utils/fmt.ts` for `{0}`, `{1}` placeholders and preserve identical placeholder indices across all 11 languages. Never chain `.replace('{0}', ...)` or leave hardcoded English strings in JSX.
3. Keep standard audio terminology consistent or recognizable across languages (*Gain*, *Q-factor*, *HPSS*, *BPM*, *Camelot*, *DSP*, *ReplayGain*, *PipeWire*, *MPRIS*). Keep navigation and button labels short (`nav.*` and `settings.nav.*` are enforced by the label budget test in `src/i18n.parity.test.ts`).

## 2. Listener-Facing Changelog (`src/data/changelog.json`)

Entries are written in English and Polish only; other UI languages show the English text.

1. Check [CHANGELOG.md](../../../../CHANGELOG.md) to decide if an entry belongs:
   - **Add**: new features, audible/visual bug fixes, crash/hang fixes, noticeable speedups, security changes affecting users.
   - **Skip**: internal refactors, tests, lint/CI tweaks, documentation, or skill/hook changes.
2. Rewrite technical changes into plain, listener-friendly sentences (one crisp sentence per item; zero internal file paths, symbol/hook/IPC names, or plumbing acronyms).
3. Append directly to the active `"isDev": true` entry at index `0` using `npm run changelog:add` (never edit `ChangelogView.tsx` or recreate `CHANGELOG_PENDING.md`):
   ```bash
   npm run changelog:add -- --stdin <<'EOF'
   {
     "type": "added",
     "en": "...",
     "pl": "..."
   }
   EOF
   ```
   Valid `type` values: `added`, `changed`, `fixed`.

## 3. Verification Gates

Run after editing dictionaries or `changelog.json`:

```bash
npm run changelog:validate
npx vitest run src/i18n.test.ts src/i18n.parity.test.ts scripts/changelog.test.mjs
npm run lint && npm run typecheck
```
