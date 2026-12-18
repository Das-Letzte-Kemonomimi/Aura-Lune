# Full-Screen Player (`BigScreenView`) Redesign Plan

> **Goal:** Bring the Full-Screen player (`src/views/player/BigScreenView.tsx`) into complete visual, mechanical, and functional parity with the redesigned **Now Playing** tab (`src/views/player/PlayerView.tsx`), eliminate the mismatched Cover / Vinyl / Cassette / VU showcases, and elevate Full Screen with calm, cinema-first features that make it feel like expanding the same instrument into a dedicated listening room.

---

## 1. Overview & Design Principles

Transitioning between Now Playing (`PlayerView`) and Full Screen (`F11` / dock maximize button) should feel seamless — like dimming the lights and stepping into a cinema version of the exact same deck, never jumping into a legacy prototype with different vinyl physics, an un-themed cassette, or missing controls.

### Core Principles

1. **Single Visual Identity:** Share the exact same visual showcase components (`CoverArtStage`, `VinylTurntable`, `TapeDeckWidget`, `VuMeterWidget`) and persisted hardware/display preferences (`nowPlayingVisualMode`, `vinylRpm`, `tapeType`, `tapeSpeed`) across Now Playing and Full Screen.
2. **Cinema-First Restraint:** Full Screen should feel *calmer and more atmospheric* than Now Playing — not a copy-paste of every button in `PlayerToolbar` and `PlayerTrackTools`. Keep secondary utilities behind clean HUD popovers (`Quick Vibes`, `Backdrop`, `Audio Path`) and let artwork, lyrics, and ambient motion own the screen when idle.
3. **Zero-Jank 60 fps Architecture:** Keep `BigScreenView` `React.memo` with zero root-level `useLivePositionMs` or `useLiveSpectrum` subscriptions. Isolate live ticks to leaf components and 1 Hz wrappers, and respect WebKitGTK compositing limits (never animate `filter: blur(...)`, use compositor `transform`/`opacity` only, cap canvas loops).
4. **Theme & Accessibility Fidelity:** Rely strictly on Tailwind v4 theme tokens (`src/styles/theme.css`), `components/ui/` primitives, Tabler icons via `src/components/ui/icons.ts`, `prefers-reduced-motion` support, full keyboard navigation, and 11-locale i18n parity.

---

## 2. Current-State Audit: Why Full Screen Feels Disconnected

### Summary Comparison: Now Playing vs. Current Full Screen

| Area | Now Playing (`PlayerView` / `PlayerVisualColumn`) | Current Full Screen (`BigScreenView`) | Gap / Offender Level |
|---|---|---|---|
| **Visual modes** | `cover` · `turntable` · `tape` · `vumeter` (`nowPlayingVisualMode`) | `cover` · `vinyl` · `cassette` (`auralune_bigscreen_visual_mode`) | **Critical** — separate storage key, missing `vumeter` showcase |
| **Album cover** | `rounded-3xl`, borderless theme `color-mix()` fallback, Kitsune `bg-accent-gradient` disc placeholder, format badge, `Match Cover` + `Upload Cover` (disabled on radio) | `rounded-4xl border-2 border-line-accent`, hardcoded hex fallback (`#1e1b4b`, `#0f172a`, `#030712`), plain `Disc` icon, `Fetch Cover` + `Upload Cover` shown under *all* modes | **Critical** — stale styling & always-visible buttons |
| **Vinyl showcase** | `VinylTurntable` plinth (`from-surface via-deep to-ink`, `inset-shadow-well`), `33⅓ / 45 RPM`, `LO-FI` chip, live RPM/BPM readout, `playbackSpeed()`, click-to-play/pause | `BigScreenVinyl` renders naked `VinylStage` with hardcoded `rpm={33}`, `tempoRatio \|\| 1` (ignores `rate_ratio` and `Bypass`), no plinth, no `33⅓ / 45`, no `LO-FI`, no click-to-play/pause | **Critical** — completely different look & wrong speed physics |
| **Cassette / Tape** | `TapeDeckWidget` + `CassetteArtwork`: 7 themes (`FE-I`, `CR-II`, `METAL`, `NOIR_GOLD`, `SAKURA_PINK`, `SKY_C90`, `MINT_90`), `ω = v/r` inertial spin (`useFrameLoop` + `stepSpin`), rollers/capstan, 4-digit counter, `3¾ / 7½ IPS`, Lo-Fi FX | `BigScreenTapeDeck`: legacy 153-line HTML/CSS cassette with hardcoded `#181926`/`#0d0e17`, fuchsia sticker, CSS `animate-spin` (no inertia, no tape themes, no IPS/counter/FX) | **Critical (#1 Offender)** — completely different component & era |
| **VU Meter** | Full 4th showcase mode with `0 VU = +4 dBu` & `Active/Standby` status | Relegated to bottom toggle (`'Spectrum' \| 'VU-Meter'`, hardcoded English strings) | **High** |
| **Z-Index / Modals** | Standard view under `ModalShell` (`z-60`) | Root is `z-90` — renders **above** `CoverArtPickerModal`, `AnalogLoFiModal`, `AudioPathInspectorModal` (`z-60`) | **Bug** — modals open invisible behind Full Screen |
| **Render frequency** | `PlayerView` is `React.memo`; ticking isolated in leaves & 1 Hz wrappers | `BigScreenView` calls `useLivePositionMs` & `useLiveSpectrum` at root (~20 re-renders/sec of entire screen) | **High (Perf)** |
| **Backdrop & FX** | `BackgroundLayer` (custom wallpaper/video) + `AnimeAmbienceFX` | Opaque radial gradient covering wallpaper; `App.tsx` forces `AnimeAmbienceFX` `'off'` | **High (Atmosphere)** |
| **Bottom controls** | `WaveformCanvas` (with loop shading, toolbar, `Seek Fade`) + `PlayerTransportControls` (Shuffle, Loop, Bookmark, A-B, Practice, Volume) | Triple-stacked: Spectrum/VU + `WaveformCanvas` + redundant clickable `<div>` progress bar + Play/Prev/Next/Volume (no Shuffle, Repeat, Bookmark, or A-B markers) | **High (Layout & Parity)** |
| **HUD auto-hide** | Always visible (normal tab) | Hides after 3.5 s even while hovering controls, focusing buttons, or dragging sliders; leaves dead flex void at bottom; `Esc` doesn't check open modals | **Medium (UX)** |

---

## 3. Visual Architecture & Layout Blueprint

Full Screen moves from a rigid stacked flex container (where the top HUD and bottom triple-deck eat vertical space and force internal scrolling) to an **Edge-to-Edge Cinema Canvas** with floating glass overlays.

### State 1: Centered Hero Mode (No Side Panel)

```text
+-----------------------------------------------------------------------------+
| [PipeWire Bit-Perfect • RubberBand] [DSP] [♪ Am7]   [Vibes][Bg][L][K][Q][H][X]|  <- Floating Top HUD (z-20)
|                                                                             |
|                        [ Cover | Vinyl | Tape | VU ]                        |
|                                                                             |
|                         +-------------------------+                         |
|                         |                         |                         |
|                         |    Unified Showcase     |                         |
|                         |  (CoverArt / Plinth /   |                         |
|                         |   TapeDeck / Cinema VU) |                         |
|                         |                         |                         |
|                         +-------------------------+                         |
|                                                                             |
|                          Track Title (Editorial)                            |
|                    Artist  •  Album Name   [♥] [FLAC]                       |
|                                                                             |
| +-------------------------------------------------------------------------+ |
| | ~~~~~~~~~~~~~~~~~~~~~~~~ WaveformCanvas (A-B + Hover) ~~~~~~~~~~~~~~~~~ | |  <- Floating Bottom Dock (z-20)
| | 01:42 ─────────────── (●) ─────────────────────────────────────── 03:58 | |
| | [Bookmark] [Ribbon]   [Shuffle][<<][▶/⏸][>>][Repeat]    [🔊 ───●─── -4dB]| |
| +-------------------------------------------------------------------------+ |
+-----------------------------------------------------------------------------+
```

### State 2: Panoramic Split Mode (Lyrics / Karaoke / Up Next Open)

```text
+-----------------------------------------------------------------------------+
| [Top HUD (auto-fades unless hovered/pinned)]                                |
|                                                                             |
|   Left Stage (42% / min 21rem)          Right Stage (58% / minmax(0, 1fr))  |
|  +----------------------------+        +----------------------------------+ |
|  |   [Cover|Vinyl|Tape|VU]    |        |  ~ faded top mask ~              | |
|  |                            |        |                                  | |
|  |  +----------------------+  |        |  Frameless Cinema Lyrics         | |
|  |  |   Unified Showcase   |  |        |  (or Word-by-Word Karaoke        | |
|  |  |  (scales fluidly by  |  |        |   or Up Next Queue Panel)        | |
|  |  |   viewport & split)  |  |        |                                  | |
|  |  +----------------------+  |        |  ~ faded bottom mask ~           | |
|  |  Title / Artist / Album ♥  |        +----------------------------------+ |
|  +----------------------------+                                             |
|                                                                             |
| [Floating Bottom Glass Dock]                                                |
+-----------------------------------------------------------------------------+
```

### State 3: True Zen / Idle Mode (HUD Hidden While Playing)

```text
+-----------------------------------------------------------------------------+
|                                                                             |
|                                                                             |
|          Showcase + Lyrics expand cleanly into full viewport height         |
|           (No dead empty flex gap at top or bottom when HUD hides)          |
|                                                                             |
|                                                                             |
|                                            +------------------------------+ |
|                                            | Up Next · [art] Song — Artist| | <- Final 10s pill
| ~ ~ ~ ~ ~ ~ ~ ~ ~ Ambient Edge Spectrum Ribbon (optional, subtle) ~ ~ ~ ~ ~ |
| █████████████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ | <- 2px glow hairline
+-----------------------------------------------------------------------------+
```

---

## 4. Pillar 1 — Unified Visual Showcase (Fixing the Biggest Offender)

All four showcase modes from `PlayerVisualColumn` (`cover`, `turntable`, `tape`, `vumeter`) are unified into shared components and synced with Now Playing's persisted state.

### 4.1 Shared Mode & Hardware State Sync

- Wire `App.tsx`'s `nowPlayingVisualMode`, `vinylRpm`, `tapeType`, `tapeSpeed`, and their change handlers into `BigScreenView` via `useBigScreenProps`.
- Retire `auralune_bigscreen_visual_mode` so switching between Now Playing and Full Screen preserves the exact active visual mode (`cover` / `turntable` / `tape` / `vumeter`) and hardware settings (`33⅓` vs `45`, tape formulation/cassette swatch, `3¾` vs `7½ IPS`) — matching how `SpectrumVisualizer`, `VuMeterWidget`, `WaveformCanvas`, and `LyricsView` already share state across both views.
- Full-screen mode switcher uses `SegmentedControl` (`tone="purple"`) with Tabler icons from `src/components/ui/icons.ts` (`Image`, `Disc3`, `CassetteTape`, `Gauge`) and i18n labels. When `chromeVisible === false`, the switcher fades softly out (or dims in pinned mode) so the artwork reads cleanly.

### 4.2 Mode 1: Shared `CoverArtStage` (`src/components/player/CoverArtStage.tsx`)

Extract the album-art stage from `PlayerVisualColumn.tsx` and `BigScreenView.tsx` into one shared component supporting two variants:

- **`variant="deck"`** (Now Playing): fixed `size-66` (`264px`), `rounded-3xl`, format corner pill, `CoverLoadingOverlay`, and the external 2-button cover grid below it inside `PlayerVisualColumn`.
- **`variant="cinema"`** (Full Screen):
  - Fluid sizing: `size-[clamp(17rem,48vh,30rem)]` in centered Hero mode; `size-[clamp(15rem,40vh,25rem)]` when a side panel is open.
  - **Same visual DNA:** `rounded-3xl`, borderless sleeve with live theme `color-mix()` fallback (`color-mix(in srgb, var(--accent-purple) 22%, var(--bg-surface))` → `--bg-deep`), Kitsune `bg-accent-gradient` disc placeholder when no cover is set, playing accent halo (`shadow-halo-xl shadow-accent-pink/45`), plus a soft blurred cover aura behind the sleeve (matching `VinylStage`'s ambient cover glow).
  - **Cover-Only Hover/HUD Actions:** Move `Match Cover` (`handleOpenCoverPicker` opening `CoverArtPickerModal`, replacing the old auto-fetch-only button) and `Upload Cover` (`handleUploadCustomCoverDirect`) into a subtle bottom-left glass pill inside `CoverArtStage` (shown only on hover/HUD-visible in `cover` mode, and hidden/disabled on radio streams). Never render cover buttons beneath Vinyl, Tape, or VU modes.
  - **Play/Pause Surface:** Optional center play/pause hover glyph matching `VinylStage`'s `group-hover/play` overlay so clicking the album sleeve pauses/resumes just like clicking the vinyl record.

### 4.3 Mode 2: `VinylTurntable` Cinema Variant (`src/components/player/VinylTurntable.tsx`)

Delete `src/views/player/bigscreen/BigScreenVinyl.tsx` (and `BigScreenVinyl.test.tsx` after porting assertions) and reuse `VinylTurntable` directly inside a 1 Hz `LiveVinyl` leaf:

- **Add `variant?: 'deck' | 'cinema'` and `chromeVisible?: boolean` props:**
  - Keeps `VinylTurntable`'s signature brushed plinth (`rounded-3xl border border-line bg-linear-to-br from-surface via-deep to-ink inset-shadow-well`), eliminating the "naked floating disc" mismatch.
  - In `variant="cinema"`, omit `max-w-69` and scale cleanly via `w-[clamp(18rem,48vh,31rem)]` (solo) or `w-[clamp(15.5rem,42vh,25rem)]` (split).
  - **Full Mechanical & DSP Parity:** Passes `vinylRpm`, `onRpmChange`, `tempo`, `rate`, `engine`, `isDspActive`, `bpm`, `dspTitle`, `onTogglePlayPause`, and `onOpenLoFi` — fixing the current bugs where `BigScreenVinyl` ignored `rate_ratio`, spun during `Bypass`, locked to `33 RPM`, and lacked click-to-pause.
  - **Zen Plinth Strip:** In `variant="cinema"`, the bottom control bar on the plinth (`33⅓ / 45`, `LO-FI`, live RPM readout) gently fades when `chromeVisible === false` so the spinning disc, tonearm, and cover label stay pure in Zen mode.

### 4.4 Mode 3: `TapeDeckWidget` Responsive + Cinema Variant (`src/components/player/TapeDeckWidget.tsx` + `CassetteArtwork.tsx`)

Delete `src/views/player/bigscreen/BigScreenTapeDeck.tsx` entirely and reuse `TapeDeckWidget`:

- **Fluid Sizing:** Make `size` optional (defaulting to `265` for `'deck'`, or omitted / fluid CSS `w-[clamp(18rem,48vh,30rem)] aspect-square` in `'cinema'` solo and `w-[clamp(15.5rem,42vh,25rem)] aspect-square` in `'cinema'` split). Because `CassetteArtwork` and `TapeDeckWidget`'s reels use a responsive `viewBox="0 0 240 145"` and percentage `transformOrigin`, scaling the outer chassis scales the entire SVG + animated spools crisply at any resolution.
- **Full Physics & Theme Parity:** Wrapped in a 1 Hz `LiveTapeDeck` leaf, giving Full Screen all 7 tape/cassette formulations (`FE-I`, `CR-II`, `METAL`, `NOIR_GOLD`, `SAKURA_PINK`, `SKY_C90`, `MINT_90`), `ω = v/r` inertial spool spin, pinch/guide rollers, 4-digit tape counter, `3¾ / 7½ IPS`, and Lo-Fi FX.
- **Cinema Nameplate Touch:** In `variant="cinema"`, render the current `trackTitle` & `artistName` cleanly inside the cassette label strip (or subtle deck nameplate) so the personalized-mixtape charm of the old `BigScreenTapeDeck` is preserved inside the authentic artwork. Gently fade the bottom speed/swatch bar when `chromeVisible === false`.

### 4.5 Mode 4: `VuMeterWidget` Cinema Showcase (`src/components/player/VuMeterWidget.tsx`)

Promote `VuMeterWidget` into the main showcase selector as the 4th mode (matching Now Playing's `Cover | Vinyl | Tape | VU`):

- Rendered inside a sleek cinema instrument bezel (`w-[clamp(20rem,54vw,38rem)]` solo / `w-full max-w-120` split) with the shared `Amber / Sakura / Cyan` backlight theme selector and `0 VU = +4 dBu (1.23V)` + live status dot footer matching `PlayerVisualColumn`.

---

## 5. Pillar 2 — Unique Full-Screen Cinema Features

While the showcase and controls match Now Playing's identity, Full Screen earns its existence with dedicated cinema-room features:

### 5.1 Dynamic Ambient Backdrop (`BigScreenBackdrop.tsx`)

Persist user choice in `auralune_bigscreen_backdrop` (`'cover-aura' | 'wallpaper' | 'void'`):

1. **`cover-aura` (Default):** Soft, oversized album-art ambient wash (`blur-3xl`, `scale-110`, static `translate3d(0,0,0)` GPU layer — never animating `filter` per WebKitGTK guidance; crossfades smoothly via `opacity` when tracks change) layered under a radial theme-tinted dark vignette (`color-mix(in srgb, var(--bg-deep) 78%, transparent)`). When a track has no cover, falls back to a soft `--accent-purple` / `--accent-pink` theme aura.
2. **`wallpaper`:** Transparent cinema vignette that lets `BackgroundLayer` (the user's custom anime wallpaper or video background) shine through instead of hiding it behind an opaque gradient.
3. **`void`:** Ultra-clean pure `--bg-deep` listening room with minimal radial accent glow for OLED displays and maximum lyric legibility.

- **Optional Full-Screen Ambience FX:** Remove the forced `isBigScreen ? 'off' : ambienceMode` kill-switch in `App.tsx`. Instead, let Full Screen respect an explicit toggle (`auralune_bigscreen_ambience`, `boolean`, defaulting to `true` when `ambienceMode !== 'off'` and `prefers-reduced-motion` is false) so Sakura Petals / Neon Rain / Fireflies / Snow / Meteors can drift behind the cinema stage when desired.

### 5.2 Smart Zen Mode, Floating Overlays & Ambient Edge

- **True Floating Chrome:** `BigScreenHud` (top) and `BigScreenDock` (bottom) sit as `absolute inset-x-0` floating glass bars (`bg-ink/70 backdrop-blur-md border-line`) rather than flex rows that leave blank holes when `opacity-0`. When the HUD hides, the showcase and lyrics naturally own 100% of the viewport center.
- **Smart Auto-Hide Guards:** The HUD stays visible (timer paused/cancelled) whenever:
  - `!isPlaying` (paused or stopped)
  - Pointer is inside Top HUD or Bottom Dock (`onPointerEnter` / `onPointerLeave`)
  - Any interactive element in HUD/Dock has keyboard focus (`onFocusCapture` / `onBlurCapture`)
  - A slider drag (`isInteractingRef`) or `Popover` menu is open
  - Any modal (`[role="dialog"]`) is open above Full Screen
  - User pinned the HUD (`auralune_bigscreen_pin_hud`, toggled via HUD Lock/Pin icon or `H`)
- **Idle Ambient Edge (Active When HUD Is Hidden):**
  - **2 px Glowing Progress Hairline** (`BigScreenIdleHairline`): hugs the bottom viewport edge (`from-accent-cyan via-accent-purple to-accent-pink`), updating cleanly via `useLivePositionMs`.
  - **Ambient Edge Spectrum Ribbon** (`auralune_bigscreen_ambient_spectrum`: `'ribbon' | 'off'`): an optional, low-profile translucent `SpectrumVisualizer` hugging the bottom edge behind/below the dock that stays alive even after the controls fade away.

### 5.3 Panoramic Right-Side Panel (`BigScreenSidePanel.tsx`)

Mutually exclusive side-panel state (`'none' | 'lyrics' | 'karaoke' | 'queue'`):

- **`none`:** Centered Hero Showcase.
- **`lyrics`:** `LyricsView` with a new optional `variant?: 'panel' | 'cinema'` prop. In `'cinema'` mode, drops the heavy card border/background and applies a soft top-and-bottom alpha fade mask so synced lyrics float organically in the cinema room while preserving `lyricsStore`, romaji mode, auto-scroll, and LRC sync tools.
- **`karaoke`:** Upgraded `BigScreenKaraoke` subscribing internally to `useLivePositionMs` (removing the root dependency), showing word-by-word accent fill, anticipation/past-line dimming, vocal stem mute status/CTA, plus optional romaji subtitle line using the shared `ROMAJI_MODE_STORAGE_KEY` preference.
- **`queue` (Up Next — Full-Screen Exclusive):** A clean, scrollable "Up Next" panel showing the active track, upcoming queue tracks (cover thumbnail, title, artist, duration, click-to-jump via `handlePlayQueueIndex`), shuffle/repeat indicators, and Infinity Queue status — so listeners can browse or jump tracks without exiting Full Screen.

### 5.4 End-of-Track "Up Next" Cinema Pill (`BigScreenUpNextToast.tsx`)

When playing, HUD is hidden (`!showHud`), the Queue side panel is closed, and a next track exists in the queue, a coarse `useLiveSelector` boolean (`durationMs > 20_000 && durationMs - positionMs <= 10_000`) slides in a compact glass preview pill (`Up Next · [cover] Title — Artist`) in the bottom-right corner during the final 10 seconds of the song.

### 5.5 Full Fidelity, Quick Vibes & Transport Parity

- **Top HUD (`BigScreenHud.tsx`):**
  - **Left cluster:**
    - Clickable `PipeWire Bit-Perfect / Hi-Fi • {engine}` pill (using `isBitPerfect` + `processingStageNames`, opening `AudioPathInspectorModal`).
    - Full `dspCombination` badge (`Σ Speed` + `Σ Pitch`, replacing the incomplete `tempoRatio`-only check).
    - Optional live chord badge (read from cached track chords via `get_cached_chords` only — never running heavy analysis on playback).
    - Contextual `LIVE` badge (radio stream) or `Playing from <Playlist>` badge when applicable.
  - **Right cluster:**
    - `Quick DSP Vibes` `Popover` button (`Nightcore`, `Slowed`, `Vocal`, `Bass`, `Flat` sharing `PlayerQuickDspVibes` logic).
    - `Cinema Settings` `Popover` (Backdrop: `Cover Aura` / `Wallpaper` / `Void`, Ambience FX toggle, Ambient Edge Spectrum toggle).
    - `Create Stem Project` button (when available).
    - Side-panel `Chip` toggles: `Lyrics` · `Karaoke` · `Up Next`.
    - `Pin HUD` toggle + `Close (Esc)` button.
- **Editorial Track Header (below/beside showcase):**
  - Track title (crisp `line-clamp-2` so long/CJK titles never push the artwork offscreen), artist (`text-accent-pink`), album (`Disc` icon, clickable to jump/open album if desired or display cleanly), inline **Favorite (Heart)** button (`handleToggleFavorite`) for library tracks, and a subtle technical pill (`FLAC · 24-bit / 96 kHz` when available).
- **Bottom Dock (`BigScreenDock.tsx`):**
  - **Single Unified Seeker:** `WaveformCanvas` (spectral bands, A-B loop shading + markers, two-phase `onSeekPreview` / `onSeekCommit`, hover timestamp tooltip, and aligned mono current/total time readouts). Deletes the redundant raw `<div>` progress bar.
  - **3-Column Transport Row (matching `PlayerTransportControls`):**
    - Left: Quick `Bookmark` save button (amber), active A-B loop indicator chip (if active), and `Ambient Spectrum` quick toggle.
    - Center: `Shuffle` · `Previous` · `Play / Pause` (`size="2xl"` primary) · `Next` · `Repeat (Off / Queue / Track)`.
    - Right: `ToolGroup` Volume cluster (`Mute` + `VolumeSlider` + `% / dB` unit toggle, isolated inside a `useLiveVolume` leaf).

### 5.6 Full-Screen Keyboard Shortcuts

All shortcuts ignore events when focus is inside text inputs/textareas/selects/contentEditable, when modifier keys are held, or when a modal `[role="dialog"]` is open on top:

| Key | Action |
|---|---|
| `Esc` / `F11` | Close Full Screen (only if no modal dialog is open above it) |
| `V` | Cycle visual showcase (`cover` → `turntable` → `tape` → `vumeter`) |
| `L` | Toggle Lyrics side panel |
| `K` | Toggle Karaoke stage |
| `Q` | Toggle Up Next queue panel |
| `B` | Cycle Backdrop mode (`cover-aura` → `wallpaper` → `void`) |
| `H` | Pin / unpin HUD (Zen lock) |

Global app playback shortcuts (`Space`, arrows, mute, etc. in `useHotkeysManager`) continue working unchanged.

---

## 6. Technical Architecture, Layering & Performance Contracts

### 6.1 Critical Z-Index Fix

Lower `BigScreenView` root from `z-90` to **`z-50`**.

- In `App.tsx`, the main shell (`AppHeader`, `MainContentRouter`, `BottomPlaybackDock`, `QueueDrawer`) is hidden (`className={isBigScreen ? 'hidden' : 'flex'}`) whenever `isBigScreen` is true, so `z-50` cleanly covers the entire viewport.
- Every modal in `AppModalsContainer` uses `ModalShell` (`modal` = `z-60`, `nested` = `z-70`, `studio` = `z-90`, `tool` = `z-100`, `top` = `z-120`), while `Toaster` is `z-125` and `VolumeOsd` is `z-130`. Dropping `BigScreenView` to `z-50` fixes the bug where `CoverArtPickerModal`, `AnalogLoFiModal`, and `AudioPathInspectorModal` opened *behind* Full Screen.
- Mount `AnimeAmbienceFX` cleanly inside `BigScreenBackdrop` (at local `z-1` above the backdrop wash and below `z-10` stage content) when `isBigScreen` is true, while keeping the app-level `AnimeAmbienceFX` paused during `isBigScreen` so there is never duplicate particle rendering.

### 6.2 `livePlayback` Render Isolation Contract

- `BigScreenView` is wrapped in `React.memo` and **never** calls `useLivePositionMs`, `useLiveSpectrum`, or `useLiveVolume`.
- Live stores are subscribed to **only** at the leaves:
  - `BigScreenProgressSection` & `BigScreenIdleHairline`: `useLivePositionMs`
  - `BigScreenLiveVinyl` & `BigScreenLiveTape`: 1 Hz `useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null))`
  - `BigScreenVolumeCluster`: `useLiveVolume`
  - `BigScreenKaraoke` & `LyricsView`: `useLivePositionMs` internally
  - `BigScreenUpNextToast`: coarse boolean `useLiveSelector` (triggers once at `remaining <= 10_000`)
  - `SpectrumVisualizer` & `VuMeterWidget`: internal `useCanvasLoop` reading `livePlayback.getSnapshot()`

### 6.3 Prop Builder & Pure Model Separation

- **`src/hooks/useBigScreenProps.ts`:** Extract the 35+ inline props currently in `src/App.tsx` into a memoized prop-builder hook (following `useAppHeaderProps` and `useBottomPlaybackDockProps`).
- **`src/views/player/bigscreen/bigScreenModel.ts`:** Pure, DOM-free helpers for cycling visual/backdrop modes, resolving upcoming queue items (handling `shuffle` + `shuffle_order` + `loop_mode` + `current_index`), computing the 10 s Up-Next trigger, and resolving keyboard shortcuts. Unit-tested directly in `bigScreenModel.test.ts`.

---

## 7. File Map

| Action | File | Purpose |
|---|---|---|
| **Create** | `src/components/player/CoverArtStage.tsx` (+ `.test.tsx`) | Shared album art stage (`variant: 'deck' \| 'cinema'`) |
| **Create** | `src/hooks/useBigScreenProps.ts` (+ `.test.ts`) | Memoized prop builder replacing inline props in `App.tsx` |
| **Create** | `src/views/player/bigscreen/bigScreenModel.ts` (+ `.test.ts`) | Pure mode cycling, queue next-track lookup, shortcut & Up-Next math |
| **Create** | `src/views/player/bigscreen/BigScreenBackdrop.tsx` | `cover-aura` / `wallpaper` / `void` backdrop + optional ambience FX |
| **Create** | `src/views/player/bigscreen/BigScreenStage.tsx` | Showcase switcher, shared visual modes, editorial track header + favorite |
| **Create** | `src/views/player/bigscreen/BigScreenSidePanel.tsx` | Right-column switcher (`lyrics` / `karaoke` / `queue`) |
| **Create** | `src/views/player/bigscreen/BigScreenQueuePanel.tsx` | Full-Screen "Up Next" queue browser & click-to-jump |
| **Create** | `src/views/player/bigscreen/BigScreenDock.tsx` | Floating bottom glass dock (waveform seeker, transport, shuffle/repeat, volume) |
| **Create** | `src/views/player/bigscreen/BigScreenUpNextToast.tsx` | Subtle 10 s end-of-track preview pill in Zen mode |
| **Modify** | `src/components/player/VinylTurntable.tsx` (+ `.test.tsx`) | Add `variant?: 'deck' \| 'cinema'` and `chromeVisible?: boolean` |
| **Modify** | `src/components/player/TapeDeckWidget.tsx`, `CassetteArtwork.tsx` (+ `.test.tsx`) | Optional responsive `size`, `variant?: 'deck' \| 'cinema'`, `chromeVisible`, cinema title label |
| **Modify** | `src/components/player/LyricsView.tsx` | Add `variant?: 'panel' \| 'cinema'` (frameless glass + vertical fade mask) |
| **Modify** | `src/views/player/sections/PlayerVisualColumn.tsx` | Replace inline cover card with shared `CoverArtStage` (`variant="deck"`) |
| **Modify** | `src/views/player/BigScreenView.tsx`, `BigScreenHud.tsx`, `BigScreenKaraoke.tsx`, `BigScreenView.test.tsx` | Thin `React.memo` shell (`z-50`), smart HUD guards, upgraded HUD & karaoke |
| **Modify** | `src/App.tsx` | Use `useBigScreenProps`; pass `isAnyModalOpen` awareness |
| **Modify** | `src/locales/*.json` (all 11 locales) | Localized labels for backdrop, pin HUD, Up Next, spectrum ribbon, VU mode |
| **Modify** | `src/data/changelog.json` (on implementation) | Listener-facing `en` + `pl` changelog entry via `npm run changelog:add` |
| **Delete** | `src/views/player/bigscreen/BigScreenTapeDeck.tsx` | Replaced by shared `TapeDeckWidget` |
| **Delete** | `src/views/player/bigscreen/BigScreenVinyl.tsx` (+ `.test.tsx`) | Replaced by shared `VinylTurntable` (port relevant assertions to `VinylTurntable.test.tsx`) |
| **Delete** | `src/views/player/bigscreen/BigScreenControls.tsx` | Replaced by `BigScreenDock.tsx` |

---

## 8. Phased Implementation Plan

### Phase 1 — Shared Showcase Parity (Fixes the #1 Offender)
- Extract `CoverArtStage` and adopt it in `PlayerVisualColumn` (`variant="deck"`) and `BigScreenStage` (`variant="cinema"`).
- Add `variant="cinema"` & `chromeVisible` to `VinylTurntable` and responsive sizing + `variant="cinema"` to `TapeDeckWidget`.
- Build `useBigScreenProps` to wire `nowPlayingVisualMode`, `vinylRpm`, `tapeType`, `tapeSpeed`, `dspCombination`, `queue`, `favorite`, and `CoverArtPickerModal` handlers into `BigScreenView`.
- Lower `BigScreenView` to `z-50` so `CoverArtPickerModal` and `AnalogLoFiModal` render above Full Screen.
- Delete `BigScreenTapeDeck.tsx` and `BigScreenVinyl.tsx`.
- **Gate:** `npm run lint && npm run typecheck && npm test` + verify all 4 modes (`Cover`, `Vinyl`, `Tape`, `VU`) stay 1:1 synced between Now Playing and Full Screen.

### Phase 2 — Cinema Backdrop, Zen Idle Mode & Render Isolation
- Implement `BigScreenBackdrop` (`cover-aura`, `wallpaper`, `void`, optional `AnimeAmbienceFX`).
- Remove `useLivePositionMs` and `useLiveSpectrum` from `BigScreenView` root; isolate live updates into leaf components.
- Convert Top HUD and Bottom Dock into floating glass overlays with hover, focus, slider-drag, popover, modal, and pin guards, plus `BigScreenIdleHairline` and the ambient edge spectrum ribbon.
- **Gate:** Verify HUD auto-hide tests pass (`BigScreenView.test.tsx`) and zero root re-renders occur on 20 Hz ticks.

### Phase 3 — Unified Transport Dock & Fidelity HUD
- Replace `BigScreenControls.tsx` with `BigScreenDock.tsx` (single `WaveformCanvas` seeker with A-B loop shading, Shuffle/Repeat/Bookmark/Volume cluster).
- Upgrade `BigScreenHud.tsx` with clickable `PipeWire Bit-Perfect / Hi-Fi` Audio Path badge, full `dspCombination`, `Quick DSP Vibes` popover, `Cinema Settings` popover, and optional cached chord badge.
- Add inline Favorite heart and format/sample-rate metadata to `BigScreenStage` editorial header.
- **Gate:** Verify all transport, bookmark, shuffle/repeat, volume, and audio-path actions work inside Full Screen.

### Phase 4 — Panoramic Side Panels & Cinema Polish
- Add frameless `variant="cinema"` to `LyricsView`.
- Add `BigScreenQueuePanel` ("Up Next") and `BigScreenSidePanel` switcher (`lyrics` / `karaoke` / `queue`).
- Upgrade `BigScreenKaraoke` with internal `useLivePositionMs` and shared romaji display support.
- Add `BigScreenUpNextToast` (10 s preview pill) and Full-Screen keyboard shortcuts (`V`, `L`, `K`, `Q`, `B`, `H`) in `bigScreenModel.ts` + `BigScreenView.tsx`.
- **Gate:** Verify keyboard shortcuts respect inputs/modifiers/open modals and side panels never cause horizontal overflow or crush the showcase on 720p/1080p viewports.

### Phase 5 — Localization, Testing & Full QA
- Add all new UI strings across all 11 locale dictionaries (`src/locales/*.json`) and pass `i18n.test.ts` and `i18n.parity.test.ts`.
- Add unit and component tests for `bigScreenModel`, `useBigScreenProps`, `CoverArtStage`, `VinylTurntable` cinema mode, `TapeDeckWidget` fluid mode, and `BigScreenView`.
- Run `./tests/run_all_tests.sh --fix` and perform visual QA across 1366×768, 1920×1080, and ultrawide viewports (with custom theme wallpapers, light/dark accents, and `prefers-reduced-motion`).
- Record a listener-facing `en` + `pl` entry in `src/data/changelog.json` via `npm run changelog:add` and validate with `npm run changelog:validate`.

---

## 9. Risks, Edge Cases & Open Decisions

### Key Risks & Edge Cases to Guard Against
- **WebKitGTK Blur Repaints:** Never transition CSS `filter: blur(...)` on `BigScreenBackdrop`; keep blur static on a GPU-promoted `translate3d` layer and crossfade track covers via `opacity` only.
- **Modal `Escape` Ordering:** Check `document.querySelector('[role="dialog"]')` (or pass modal-open state) before closing Full Screen on `Escape`, so pressing `Escape` inside `CoverArtPickerModal` or `AnalogLoFiModal` closes the modal first.
- **Long / CJK Track Titles & Font Scaling (`--font-delta`):** Users can scale UI fonts from 13–20 px. Clamp metadata lines (`line-clamp-2`) and use viewport-aware `clamp()` sizing on the showcase so text never pushes the turntable or cassette offscreen on 768p laptops.
- **Radio / Live Streams:** `durationMs` is `null`/0 and `isPlayingRadioTrack` is true — hide `Match Cover` / `Upload Cover`, hide the 10 s `Up Next` pill, and display the `LIVE` indicator cleanly without `0:00 / --:--` glitches.
- **Reduced Motion (`prefers-reduced-motion`):** Disable backdrop crossfade slides, ambient FX particles, and spinning animations when reduced motion is preferred.

### Open Design Decisions (Confirm Before Coding)
1. **Visual Mode Sync vs. Separate Default:** Should Full Screen share `nowPlayingVisualMode` 1:1 with Now Playing (recommended for seamless continuity), or keep a separate preference that merely *initializes* from Now Playing?
2. **Default Full-Screen Backdrop:** Should Full Screen default to `cover-aura` (blurred album-art glow, recommended) or `wallpaper` (showing the user's custom anime background behind a cinema vignette)?
3. **Lyrics Default State:** Should Full Screen remember whether the right panel (`lyrics` / `karaoke` / `queue` / `none`) was open across sessions (`auralune_bigscreen_side_panel`) instead of resetting to Lyrics open every time?
