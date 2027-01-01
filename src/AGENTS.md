# AGENTS.md: Frontend (`src/`)

This file gives agents the essentials for the React frontend. The repository-wide rules (quality gates, commits, releases) are in the root [`AGENTS.md`](../AGENTS.md). The detailed map (every view, hook and context) is in [`docs/developer/frontend-architecture.md`](../docs/developer/frontend-architecture.md). Read it when you need that depth.

## What this is

The Aura-Lune UI is a React 19 + TypeScript (strict) + Vite single-page app rendered in the Tauri 2 WebView. It never touches files, audio or the network itself. Everything goes through typed IPC to the Rust host in `src-tauri/`, and the Rust host pushes live state back as events:

- **Commands** (React → Rust): `invoke()` from `src/api/ipc.ts`.
- **Events** (Rust → React): `auralune://playback-progress` (position, every 50 ms while playing, less often when the window is in the background or hidden), `auralune://playback-status` (the full status: on any other change, and once a second), `auralune://playback-error`, `auralune://update-checked`, `auralune://update-progress`, …

## Commands

```bash
# Dev
npm run tauri dev              # Full app: Tauri shell + Vite on 127.0.0.1:5173
npm run dev                    # Vite only, in a browser (no Tauri APIs; IPC calls fail)

# Quality gates (run before committing)
npm run lint                   # oxlint (.oxlintrc.json)
npm run typecheck              # tsc -b (strict)
npm test                       # vitest run (jsdom), src/**/*.test.ts(x)
npm run test:watch             # vitest in watch mode

# Run a single test file
npx vitest run src/state/livePlayback.test.ts

# After adding/removing/renaming a Tauri command
npm run gen:commands           # Regenerates src/api/commands.generated.ts from src-tauri/src/lib.rs

# Production bundle
npm run build                  # tsc -b && vite build → dist/
```

`npm test` runs only the Vitest suites. Rust tests, the smoke test and the other CI stages run through `./tests/run_all_tests.sh` (see the root `AGENTS.md`). Put pure logic in helpers under `utils/`, `state/` or a `*Model.ts` file next to the component, and test it without rendering (e.g. `components/player/piano-roll/pianoRollModel.ts`).

## Architecture in 60 seconds

```
src/
  main.tsx  App.tsx        React root; App is `<AppProviders><AppShell/></AppProviders>`
  contexts/                AppProviders, appContexts.ts (state/actions hooks per domain), domains/
  api/                     ipc.ts (the only invoke), settings.ts (SettingKey union),
                           commands.generated.ts (generated, never edit)
  state/                   livePlayback.ts (live position/volume store),
                           volatileStores.ts (messages, sleep countdown, download progress),
                           visualizerFeed.ts (bands, levels, loudness and scope at 60 Hz),
                           statusCommit.ts (when App state may re-render)
  hooks/                   Domain hooks (use*Manager, usePlaybackController, useToasts,
                           useTauriEvent, usePersistedState…)
  views/                   Feature screens: player, library, dsp, playlists, stems,
                           stats, settings, changelog, onboarding (first-run setup); big views split into sections/
  components/
    layout/                AppHeader, BottomPlaybackDock, MainContentRouter; shell/ and viewHosts/ read the contexts
    modals/                Lazy-loaded dialogs, AppModalsContainer; hosts/ read the contexts
    player/                Turntable, TapeDeck, VU meter, spectrum, waveform, lyrics, piano-roll/
    library/  common/      Library panes; shared widgets (ToggleSwitch, MarkdownText…)
  types/                   Backend contracts, each defined once in its domain module
  utils/                   DSP math, AutoEQ data, formatters (timeFormat, fmt, fileSizeFormat)
  locales/  i18n.ts        en, pl, de, fi, la, es, pt-BR, fr, ru, ja, zh-CN dictionaries + loader
  data/changelog/          In-app changelog: unreleased.json, releases/X.Y.Z.json
  test/                    setup.ts, ipcMock.ts, canvasMock.ts
  components/ui/           Shared primitives (Button, Chip, Card, fields, ModalShell…), tones.ts, icons.ts (icon barrel)
  components/icons/        The Kitsune icon set: createIcon.tsx and one file per group
  index.css  styles/       Tailwind entry; theme tokens, base layer, project utilities
```

### How frontend talks to backend

Always go through `src/api/ipc.ts`. Its `invoke` accepts only `CommandName` (the generated union), so `tsc` rejects unknown commands. It rethrows every failure as `IpcError { code, command, message }`; use `errorMessage(e)` / `isIpcError(e, code?)`. oxlint's `no-restricted-imports` forbids importing `invoke` from `@tauri-apps/api/core` anywhere outside `src/api/`, `src/test/` and test files. Settings go through `getSetting` / `setSetting` in `api/settings.ts`; the backend refuses keys it does not list, so a new key goes in `SETTING_KEYS`, in `UI_SETTING_KEYS` (`src-tauri/src/commands/ui_settings.rs`) and in a class in `crates/storage/src/backup/setting_class.rs`. Keys that a command of their own saves go in `READ_ONLY_SETTING_KEYS` / `UI_READ_ONLY_SETTING_KEYS` instead. Subscribe to backend events with `useTauriEvent(name, handler, enabled?)`, never raw `listen()`. In hooks, run a command through `useAttempt` (shows the error) or `useLoad` (drops late answers) instead of a new `try`/`catch` or cancel flag, and listen to the window with `useWindowEvent`.

### Adding a Tauri command

1. Implement and register it on the Rust side (see [`src-tauri/AGENTS.md`](../src-tauri/AGENTS.md)).
2. Run `npm run gen:commands`. `src-tauri/tests/it/ipc_contract_test.rs` fails if the generated file is stale or if any `invoke('…')` targets an unregistered command.
3. Call it with `invoke('command_name', { camelCaseArgs })` from `src/api/ipc` inside the relevant domain hook, not directly from presentational components.
4. Cover the hook with a Vitest test using the shared `invokeMock`.

### Live playback state

The backend playback ticker is the clock. The frontend never polls; a watchdog falls back to `get_status` once per second only if events stop while the window can be seen.

- Progress and status events publish `position_ms` and settled `volume` to `state/livePlayback.ts`, and so do seek and volume gestures. Neither gestures nor progress events touch React state. React state in `AppProviders` updates only when `shouldCommitStatus` (`state/statusCommit.ts`) reports a structural change (state, track, DSP, EQ), so `AppProviders` stays idle while playing uninterrupted.
- Anything that draws progress or volume controls reads `useLivePositionMs(fallback)`, `useLiveVolume(fallback)`, or `useLiveSelector(...)`. Event handlers that need the exact position or volume call `currentPositionMs(fallback)` / `currentVolume(fallback)`. **Never read `status.position_ms` or `status.volume` directly**: `AppProviders` does not follow them.
- Visualizers and level meters call `useVisualizerFeed()` and read `currentVisualizerFrame()` inside their canvas loop. Frames arrive over a Tauri `Channel`, never through React state or the status events.
- Seeking is two-phase: `handleSeekPreview` writes only to `livePlayback` while dragging (no IPC, no re-render), and `handleSeekCommit` sends one `seek` on release. `isSeekingRef` / `isVolumeInteractingRef` guard against rubber-banding.
- Per-frame logic (A-B loop) runs inside the progress and status handlers in `usePlaybackController`, not in effects on `status`. Canvas loops (`useCanvasLoop`, `useFrameLoop`) sleep when paused and in a hidden window. In the background they draw 15 frames a second unless `inBackground` says `freeze` (decoration) or `live` (lyrics, position). Read `state/windowActivity` instead of `document.hidden`, which some desktops never set. Poll for data that is only shown with `useVisibleInterval`, not `setInterval`.

### Views, sections & modals

- **Views, sections & modals**: Large views and modals are thin shells that compose **section components** from a sibling folder (`views/player/sections/`, `views/library/sections/`, `views/dsp/sections/`, …). Keep `AppShell.tsx` and `AppModalsContainer.tsx` declarative: put new domain state, IPC calls and handlers in a `hooks/use*Manager.ts` and join it in `contexts/domains/use*Domain.ts`. A section's props are `Pick<ParentProps, …>` plus the parent locals it reads; non-ticking sections get the coarse `status` and are `React.memo`. Keep parent views under ~500 lines.
- **Modals**: `AppModalsContainer` reads only which dialogs are open. To add one: add an `isXOpen` / `setIsXOpen` state pair (plus any payload state) to `hooks/useModalManager.ts`, create the component, write a small `XHost` in the matching `components/modals/hosts/*ModalHosts.tsx` that lazy-loads it and reads its values from the contexts, and add a row to `DIALOGS` in `AppModalsContainer`.
- **App contexts** (`contexts/appContexts.ts`): Preferences, Shell, ModalState, Dsp, Playback and Library, each with `useXState()` (values) and `useXActions()` (functions, which hardly ever change). Only *hosts* read them (`layout/shell/`, `layout/viewHosts/`, `modals/hosts/`, `AppSettingsHost`, `BigScreenHost`, `OnboardingHost`) and pass plain typed props on, so views stay testable without providers and a missing value does not compile. A value has exactly one owner: `joinManagers` rejects two managers that return the same name. Memoize every object a manager returns, or the whole context changes on each render. In tests, wrap hosts in `TestAppContexts` (`src/test/appContexts.tsx`).

## Conventions

- **TypeScript only**, `strict: true`. No `any` outside tests. Use `catch (e: unknown)` + `errorMessage(e)`. Backend contracts live once in `types/<domain>.ts`, and `types/player.ts` re-exports them.
- **Styling**: Tailwind CSS v4 (CSS-configured in `index.css` → `styles/{theme,base,utilities}.css`, no `tailwind.config.*`). Use live theme tokens (`bg-surface`, `text-fg-muted`, `border-line`, `bg-accent-pink/15`), never hex/rgba; merge conditional classes with `cn()` and pass runtime values via `cssVars()`. Build controls and dialogs from `components/ui/` primitives (`ModalShell`, `Button`, `IconButton`, `Card`, `SettingRow`, `TextField`, `Popover`, `Callout`, …); leave hover/focus/disabled states to `styles/base.css` and `aria-*/data-*` variants. [`DESIGN.md`](../DESIGN.md) says how screens should look; follow the `tailwind-v4` skill (`SKILL.md` + `references/primitives.md`) to build them. No CSS modules.
- **Icons**: the app's own set, Kitsune, imported only from `components/ui/icons.ts`. Each icon is a component made with `createIcon` in `components/icons/{media,arrows,actions,objects,world}.ts`. To add one, draw it by the rules under "Icons" in [`DESIGN.md`](../DESIGN.md) and export it from the group it belongs to; never add an icon library or an inline `<svg>` icon. Pass `fill="currentColor"` for a solid glyph and `stroke` for the stroke width; use the `icon-inline` utility for an icon inside running text. Never use emoji or text glyphs (✓ ● ⚠) as icons, also not inside locale texts (`i18n.parity.test.ts` checks them).
- **Lint limits** (`.oxlintrc.json`, errors): complexity 20, nesting 4, no `any`, no `!`, no unsafe `as`, no conditions that are always true, exhaustive `switch`, no import cycles. Split the function or model the states as a discriminated union; do not disable the rule.
- **Hooks**: `react-hooks/exhaustive-deps` is an **error**. An intentional mount-only effect needs an `oxlint-disable-next-line` with a reason. Long-lived timers read the latest values through refs (`useSleepTimer`, `useHotkeysManager`).
- **State**: component state via hooks, domain state in `use*Manager` hooks, per-frame data in `livePlayback`. UI preferences use `usePersistedState` (one key for read and write, `parse` validator), not hand-written `localStorage` pairs.
- **Formatting values**: use `utils/timeFormat.ts`, `utils/fileSizeFormat.ts`, and `fmt(template, …args)` for `{0}` placeholders. Never chain `.replace('{0}', …)` or write a local formatter copy.
- **Views & Modals**: All main tabs (`Now Playing`, `Library`, `DSP`, `Playlists`, `Stem Projects`, `Radio`, `Stats`) in `MainContentRouter.tsx` (`React.lazy` + `<Suspense fallback={<ViewLoadingSkeleton … />}>`), `AppSettingsHost`, `BigScreenHost` and `OnboardingHost` in `AppShell.tsx` (`<Suspense fallback={null}>`; a host puts the props together, so that work runs only while its screen is open; every settings tab is statically imported into one chunk, so switching tabs never shows a loading state, except the changelog), and all modal dialogs in `AppModalsContainer.tsx` (`React.lazy` + `<React.Suspense fallback={null}>`) are conditionally mounted so each screen loads its JS chunk on demand.
- **i18n**: `en.json` is static while the other 10 dictionaries (`pl`, `de`, `fi`, `la`, `es`, `pt-BR`, `fr`, `ru`, `ja`, `zh-CN`) load on demand via `loadLocale(lang)` (`useAppBootstrap`, `LanguageSelector`). Every user-visible string goes in all 11 `locales/*.json`. `i18n.test.ts` (all English keys exist everywhere) and `i18n.parity.test.ts` (no stale keys, same `{n}` placeholders, label budget) must pass. Follow the `i18n-and-changelog` skill when adding UI copy or listener-facing release notes.
- **Performance**: wrap layout and player components that receive ticking props in `React.memo`. Virtualize long lists (`useVirtualScroll`, `useQueueVirtualScroll`). Import components from their own module, never through a folder-wide `index.ts`: a barrel pulls every widget into the first chunk. Update hover tooltips on canvases imperatively, not through React state. Canvas and rAF animations go through `useFrameLoop` / `useCanvasLoop` with a `maxFps` cap, cache layers and gradients instead of redrawing static parts, and never use per-frame `shadowBlur`.
- **Conventional Commits** (`feat(player): …`, `fix(library): …`); see the root `AGENTS.md`.

## Testing

- Vitest with jsdom. `src/test/setup.ts` globally mocks `@tauri-apps/api/core`. Import the shared mock with `import { invokeMock } from '../test/ipcMock'`; it resets to resolve `undefined` before each test. **Do not add per-file `vi.mock('@tauri-apps/api/core')` blocks.**
- Canvas components use `src/test/canvasMock.ts`. Test files sit next to their source as `*.test.ts(x)`.
- Test active behaviour only. Never assert that a removed feature or element is absent; delete obsolete tests instead.
- Don't assert CSS class names or DOM layout (jsdom computes none), default `useState` values, or that a prop is passed through unchanged. Test what the user can do and what they are told: clicks, keys, roles, names and `aria-*` state.

## Changelog data

[`data/changelog/`](data/changelog/) is the Single Source of Truth for the in-app changelog (`Settings → Updates & Changelog`). Read [`../CHANGELOG.md`](../CHANGELOG.md) for humanization rules and [`../docs/developer/agent-pipelines.md`](../docs/developer/agent-pipelines.md) for the CLI pipeline (`npm run changelog:add`, `changelog:validate`, `changelog:promote`). **Never hardcode entries in `ChangelogView.tsx`.** On `dev`, append listener-friendly `en` + `pl` entries to `unreleased.json` (`dev` builds show it, `stable` builds hide it); shipped `releases/X.Y.Z.json` files stay as they are.
