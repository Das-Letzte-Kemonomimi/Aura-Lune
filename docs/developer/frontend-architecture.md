# Frontend Architecture

Reference for the React 19 + TypeScript frontend in `src/`. Rules agents must follow live in [`src/AGENTS.md`](../../src/AGENTS.md).

## Views & Screens (`src/views`)
**Section components.** Large views and modals are thin shells that compose section components from a sibling folder (`views/player/sections/`, `views/library/sections/`, `views/dsp/sections/`, `views/downloads/sections/`, `views/player/bigscreen/`, `views/settings/audio/`, `components/modals/export/`, `components/modals/parametric-eq/`, `stem-studio/`). A section's props are typed `Pick<ParentProps, …>` plus the few parent locals it reads, and the parent renders it as `<Section {...props} status={…} />`. Sections that do not draw live progress receive the coarse `status` and are `React.memo`. Keep new UI in a section file; parent views should stay under ~500 lines.

- **`views/player/`**:
  - `PlayerView.tsx`: Main playback screen shell → `sections/`. The **stage** (`styles/player.css`, sized by `useStageSize` from its own width) holds `PlayerDeck` (cover, vinyl, tape, VU), `PlayerDisplay` (`PlayerTrackHeader`, `PlayerCounter`, `PlayerVisualizer` + `VisualizerGallery`, `PlayerProgressSection`, `PlayerLamps`), `PlayerFaceplate` (transport, volume, `PlayerAtmosphereMenu`, `PlayerMoreMenu`), `PlayerSoundRow` (+ `PlayerEqMenu`) and `PlayerToolsRow`. Below it `PlayerPanel` shows one tab, `PlayerQueuePanel` or `LyricsView` (`usePlayerTab`). Anything switched on must stay visible on the stage: a pressed button, a lamp, or both. The player bar takes over when the faceplate leaves the view (`onTransportVisibilityChange`). `PlayerView` hands the per-second sleep countdown only to `PlayerDisplay` (lamps) and `PlayerFaceplate` (Atmosphere menu), so the other sections keep their memoization. `queueTrackMeta.ts` resolves queue items to library metadata.
  - `BigScreenView.tsx`: Cinematic full-screen player → `bigscreen/` (HUD, vinyl, tape deck, controls).
- **`views/library/`**:
  - `LibraryView.tsx`: Library view shell → `sections/`. The Tracks sub-view is one panel: header, `LibraryToolbar` (search, `LibraryFilterMenu`, Facets, `SortMenu` with grouping, column picker), `LibraryCollections`, `FacetsFilterPane`, `LibraryActiveFilters` (a removable chip for every active filter) and `LibraryTracksView`. Album grid, album detail and artists (`ArtistTrackTable`) sit in a panel below. Also the refresh progress/summary, scan and MusicBrainz match panels. Filters live in `libraryFilterModel.ts` and stay active while the Facets pane is closed. Setter/state prop types come from `ReturnType<typeof useLibraryManager>`.
- **`views/dsp/`**:
  - `DspStudioView.tsx`: Audiophile DSP rack shell → `sections/` (engine selector, pitch/tempo/rate sliders, reverb, presets, mastering rack, graphic EQ).
- **`views/playlists/`**:
  - `PlaylistsView.tsx`: Playlists view shell → `sections/`. `PlaylistShelf` (one row of sleeves or "Show all", find, new playlist, right-click actions) above the open playlist: `PlaylistDetailHero` and `PlaylistTrackTable`. M3U8 export/import and smart playlists.
  - `RadioView.tsx`: Live anime, J-Pop, and Lo-Fi internet radio streaming stations.
- **`views/stems/`**:
  - `StemProjectsLibraryView.tsx`: Stem project manager and multi-track separation hub.
- **`views/downloads/`**:
  - `DownloadsView.tsx`: URL & playlist download view shell → `sections/` (`NewDownloadForm`, `JobQueue`, `FinishedList`), also hosted in the secondary pop-out window (`DownloadsWindow.tsx` via `?view=downloads` in `main.tsx`).
- **`components/player/piano-roll/`** (Music Analysis Studio → Piano-Roll & MIDI): `PianoRollView` (memoized shell: data loading, toolbar, MIDI export, loading/empty/error states) → `PianoRollCanvas` (`useCanvasLoop`, device-DPR buffer, position extrapolated from `livePlayback` via `extrapolatePositionMs`/`easeDisplayPosition`, draws only the notes inside the window, loop sleeps when paused; Follow mode keeps the playhead at 30%, wheel scrolls rows when they overflow (else pans time; Shift/horizontal wheel always pans time), Ctrl+wheel time zoom, Alt+wheel and the ± buttons set the row height (`null` = auto), vertical drag and a draggable scrollbar scroll rows without leaving Follow (Follow re-centres rows only until the first manual scroll), edge markers show notes hidden above/below; time zoom and row height are persisted (`auralune_piano_roll_px_per_sec`, `auralune_piano_roll_row_height`, `auto` or px); click seeks in CSS pixels from the geometry of the last drawn frame; hover tooltip is updated imperatively, never through React state) · `pianoRollModel.ts` (pure: pitch range, `visibleNoteRange` binary search with `maxDuration` look-back, coordinate mapping, grid/ruler ticks, density, hit-test) · `pianoRollLayers.ts` (offscreen keyboard/row-stripe and minimap layers, rebuilt only when their key changes). `MusicAnalysisModal` does not read the live position — tabs that need it read it themselves (`ChordTimelineView` uses `useLivePositionMs`; the piano roll reads `livePlayback` in its draw loop).
- **`views/stats/`**:
  - `StatsDashboardView.tsx`: Thin shell over `sections/` (`HeroSection` with the range selector and listening-style chips, `KpiRow`, `TopChartsSection`, `RhythmSection`, `HabitsSection`, `SoundDnaSection`, `AudiophileSection`, `LibrarySection`, plus `StatsLoading`). One `useRecap(range)` call feeds every section; the range selection is persisted (`auralune_stats_range`) and each state (loading, error with retry, empty) is handled in the shell. Routed via `MainContentRouter` when `activeTab === 'stats'`.
  - `rangeModel.ts` (range selection, persistence parsing, mapping to the backend `RecapRange`), `recapModel.ts` (pure: `deltaPercent`, `rankMovement`, `derivePersonas`), `statsFormat.ts` (locale-aware formatters, `calendarSpan`), `statsModel.ts` (library composition only: listening figures come from the recap).
- **`components/charts/`**: Hand-rolled SVG charts with no chart dependency (`ColumnChart`, `RadialClock`, `WeekHeatmap`, `CalendarHeatmap`, `Donut`, `Sparkline`, `CamelotWheel`) and the HTML `BarList` (covers, rank-movement chips, row actions). Colours come from `tone` through `currentColor`. Tooltips are instant: `ChartFrame` wraps each chart and shows the `data-tip` text of the hovered element (a native `<title>` waits about a second). Charts also read without hovering: `ColumnChart` writes compact values over the bars that have room, `Donut` lists every slice in a `ChartLegend` with value and share (the tail is merged into a gray "other"), `CamelotWheel` names its top keys and rings and outlines its labels so they stay readable on a bright slice, and `Sparkline` can print its first and last point. Every drawing is `aria-hidden` with an `sr-only` data table (`ChartTable`). Geometry is pure in `scale.ts`.
- **`components/modals/recap/`**: The Recap story. `AuraluneRecapModal` is a full-screen `ModalShell` with progress pips, tap zones, arrow keys and an optional 7 s auto-advance (`useStoryNavigation`; paused on hover/focus, never under `prefers-reduced-motion`). `recapStoryModel.ts` decides which slides exist (slides without data are skipped), titles the range and picks the backdrop cover; each slide lives in `slides/`. The range is chosen on the first slide with the shared `RangePicker`.
- **`views/changelog/`**:
  - `ChangelogView.tsx`: Paginated version history driven by [`src/data/changelog.json`](../../src/data/changelog.json) with configurable page sizes (3, 5, 10), first/last, prev/next, and smart ellipsis page navigation.
- **`views/onboarding/`**: The first-run setup, a window-sized `ModalShell` (`placement="window"`, `size="window"`) that `AppShell` shows while `isOnboardingOpen`; the app behind it is hidden and `useHotkeysManager` is off. `OnboardingHost` reads the contexts and, on a real first run, picks the system language. `OnboardingView` holds the current step; the steps (`sections/`) apply every choice at once through the same handlers as Settings. `SetupUnit` is a display-only copy of the deck, song counter and lamps: give it the real `isPlaying`, because the decks also drive the vinyl noise. Escape goes back a step and never ends the setup. An empty library shows `components/library/AddMusicState` (Library, and `PlayerWelcomePanel` on Now Playing).
- **`views/settings/`**:
  - `AppSettingsModal.tsx`: Tabbed settings container (general, appearance, **shortcuts**, playback, audio, library, integrations, providers, data, tools, **updates** — also hosts the changelog, about). `AboutSettingsView` shows the real version/channel/commit from `useUpdateManager`, the creator links, the no-warranty notice (directly under the links, body text in a small size) and the tech stack. It has no shortcut list and no Changelog button.
  - `ShortcutsSettingsView.tsx` (Settings → Shortcuts): every shortcut action grouped by category with its current keys. A row's key button enters capture mode (a window-level capture-phase `keydown` listener with `stopImmediatePropagation`, so neither the global hotkeys nor a dialog's Esc see the press; Esc cancels). A key already used by another action asks for a swap, a key of a fixed action (Esc, Ctrl+K) is refused, each changed row has a reset button, and "Reset all" asks for confirmation. It takes only `loc` and reads and writes the keys through `useShortcutBindings`, so it needs no prop builder.

## Domain Hooks (`src/hooks`)
- **`usePlaybackController`**: Coordinates higher-level play, pause, next, previous, stop, seek, and loop operations. Play counting is not done here: the backend ticker records plays and emits `auralune://play-recorded`, which this hook turns into a `play_count` / `last_played_at` patch on the loaded tracks. It composes `useVolumeController`, `useScrobbleTracker`, `useTrackBookmarks`, `useSeekAndLoop` and `usePlaybackStatusSync`.
- **`useRecap` / `useTrackListeningStats`** (`hooks/useRecap.ts`): load `get_recap` / `get_track_listening_stats` with the WebView's UTC offset; stale data is cleared when the range or track changes, late responses are ignored and errors are kept in state. **`useCountUp`**: eased counting figure that honours reduced motion.
- **`usePlaybackQueue`**: Queue management, reordering, shuffling, removing, and virtualized queue tracking.
- **`useLibraryManager`**: The library's public hook. It composes `useLibraryData` (loading), `useLibraryQueryState` (search, filters, sorting and paging, over the pure `localTrackListModel` / `localAlbumListModel`), `useAlbumDetail`, `useLibraryCoverSync` and `useLibraryScanner`.
- **`useLibraryPlaybackActions`**: Favorites, track ratings, play count resetting, adding tracks to playlists.
- **`useDspManager`**: DSP engine selection, 10-band graphic EQ, parametric EQ, compressor, saturator, limiter.
- **`useThemeManager`**: Theme tokens, custom wallpaper uploads, overlay opacity, and blur radius.
- **`useModalManager`**: Central modal state: one `isXOpen` / `setIsXOpen` pair (plus payload state) per modal.
- **`useUpdateManager`**: update state (`buildInfo`, `info`, `checking`, `installing`, `installed`, `progress`, `error`, `hasUpdate`) and actions `checkNow`/`install`/`restart`/`skip`/`setAutoCheck`. Listens to `auralune://update-checked` and `auralune://update-progress`; reads settings `update_check_enabled` and `update_skipped_version`. `hasUpdate` drives the pulsing "Update" badge next to the version in `AppHeader`, which opens Settings → Updates (`views/settings/UpdatesSettingsView.tsx`, auto-check uses the shared `components/common/ToggleSwitch`, the update card is collapsed by default (pill, version, buttons; notes expand on demand), release notes render through `components/common/MarkdownText` + `utils/markdown.ts` (safe parser, no `innerHTML`), the Updates tab shows a pill while `hasUpdate`; managed installs get **Download & install** → **Restart now**, other install kinds a notice). Strings live in the `updates` locale namespace.
- **`useAudioSettings`**: Audio device selection, buffer sizes, bit-perfect toggle, volume OSD configurations.
- **`usePlaylistManager`**: Playlist CRUD, M3U8 import/export, and radio stations. It also remembers which playlist the queue items made by playing a playlist came from (`queueOrigins`, `utils/playlistOrigins.ts`; not saved). Matching the playing item's id against it lets Now Playing show "Playing from playlist" and offer "Remove from playlist"; replacing the queue with anything else makes the match stop on its own.
- **`useTranscodeManager`**: Audio conversion jobs, background progress tracking, and range exports.
- **`useMusicBrainzManager`**: MusicBrainz release queries, cover art fetching, and manual cover uploads.
- **`useScrobblerManager`**: Last.fm and ListenBrainz session authentication and scrobble dispatch.
- **`useSessionManager`**: App session bootstrap, audio health check, and system diagnostic reporting.
- **`useAmbienceMode`**: Ambient anime particle visualizers (Sakura, Neon Rain, Fireflies, Snow, Matrix Rain, Momiji, Embers).
- **`useVolumeUnit`**: Toggle volume display between percent (`%`) and decibels (`dBFS`).
- **`useInfinityQueue`**: Auto-recommendation queue continuation based on genre and artist similarity.
- **`useHotkeysManager`**: Global keyboard shortcuts coordinator with text-input guard. Registers one `keydown` listener and reads the latest props, the active key bindings and the hidden views through refs. `matchAction(event, bindings)` turns a key press into a `ShortcutActionId` and a `switch` runs the handler; the keys themselves are not in the hook.
- **`useShortcutBindings`**: The keys of every shortcut action: the defaults from `utils/shortcutBindings.ts` with the user's choices on top, saved as overrides only in `localStorage['auralune_shortcuts']` through `usePersistedState` (so the hotkey hook, the Settings → Shortcuts tab, the `?` cheat sheet and `VolumeSlider` stay in sync with no context). Returns `bindings` plus `setBinding`, `swapBindings`, `resetBinding`, `resetAll` and `isCustomized`. `useShortcutKeyLabels()` gives each action's keys as text, labelled for the user's keyboard layout (`navigator.keyboard.getLayoutMap()` where the browser has it).
- **`useTauriEvent`**: Subscribe to a backend event (`useTauriEvent(name, handler, enabled?)`). Always use it instead of raw `listen()` in components/hooks — it keeps the latest handler and unsubscribes even when unmounted before `listen()` resolves.
- **`usePlaybackErrorToasts`**: Shows `auralune://playback-error` events from the playback ticker as error toasts (mounted once in `App`). Events with `code: 'tool_missing'` go to `useToolMissingToasts` instead.
- **`useToolMissingToasts`**: Any `invoke` that fails with `tool_missing` raises the `auralune:tool-missing` window event (`notifyToolMissing` in `api/ipc.ts`); this hook (mounted once in `App`) shows it as an error toast with an "Open External tools" action.
- **`useExternalTools`**: State and actions for Settings → External tools (yt-dlp and Deno status, install/update/remove, `auralune://tool-install-progress`, `auralune://tools-updated`, the `tools_auto_update` setting).
- **`useDownloadsManager`**: FIFO `yt-dlp` download queue, URL probe, persisted defaults (`ytdlp_*` settings), `auralune://ytdlp-download-progress` / `auralune://ytdlp-download-item-done` listeners, and playback/queue handoff.
- **`useToasts`**: In-app notification queue (`showMessage(text, isError, action?)` is stable; per-toast timers, max 3 visible, duplicates collapsed and keep an earlier action; toasts with an action stay at least 8 s; info messages hidden unless `showInfo`).
- **`requestOpenSettings(tab)`** (`state/settingsNavigation.ts`): Opens Settings on a tab from any component (a dialog section, a toast action) through the `auralune:open-settings` window event that `useModalManager` handles. Dialogs above Settings close themselves first.
- **`usePersistedState`**: `localStorage`-backed state where read and write share one key (`parse` validator, `legacyKeys` migration). Every mounted instance on a key stays in sync (a module-level subscriber registry plus the `storage` event), so a setting shown in several places, such as the lyrics romaji mode or the visualizer mode, changes everywhere at once. `parseBoolean` and `parseOneOf` cover the common parsers. Use it for new UI preferences instead of hand-written `getItem`/`setItem` pairs.
- **`useSleepTimer`**: Sleep timer countdown/fade-out; interval reads latest values via refs so frequent host re-renders do not reset it.
- **`useStableCallback` & `useShallowMemo`**: Keep handler identities and shared objects `Object.is`-stable across unrelated parent renders without manual dependency lists.
- **`useArtistsIndex`**: Lazily groups and filters library artists only while the Artists sub-view is open, avoiding background artist grouping when browsing Tracks or Albums. With the canonical index from **`useCanonicalArtistIndex`** (`get_artist_index`, re-read when `tracks` changes) each artist lists its own tracks plus guest/voice-actor credits (`otherTracks`); without it tracks are grouped by their raw artist tag. `countArtists` applies the same rules for the toolbar total.
- **`useLibraryRefresh`**: "Refresh library" state, composed into `useLibraryManager`: runs `refresh_library`, follows `auralune://library-refresh-progress` (and reads `get_library_refresh_progress` on mount to pick up a running refresh), then reloads the library and keeps the summary until dismissed. `startLibraryCheck` is the quick variant (`check_library_folders`).
- **`useLibraryFolders`**: the music folders in Settings → Library, composed into `useLibraryManager`: list, add (`pick_folder` → `add_library_folder` → quick check), remove, and the optional check once at startup (`library_check_on_startup`). Errors are shown inside the settings window.
- **`useVirtualScroll` & `useQueueVirtualScroll`**: Windowed rendering for the playback queue (mounted inside `PlayerQueuePanel` so the scroll listener is only attached while the player tab is active). The playlist table uses `useVirtualScroll` inside the page scroller (`PlaylistTrackTable`): rows carry `data-row`, their position in the list, which `useRowKeyboard` and the drag code use because a row may not be rendered. The library table is paginated instead (`paginationModel.ts`, page size persisted, 100 by default), and rows outside the window skip layout and paint (`content-visibility` in `styles/track-table.css`).
- **Shared track table** (`components/track-table/`): Library, Playlists and the queue use the same header band (sort on click, drag or Alt+arrows to move a column, resize handles), row surface and footer. `useTrackTableFit` turns the saved columns and the measured width into `--track-cols`: columns tighten towards their minimum before any is hidden. `useRowSelection` (Shift for a range) and `useRowKeyboard` cover selection and keys. The queue passes `tableRoles={false}` because it is a listbox, not a table. Dragging uses pointer events, since the app window takes over HTML drag and drop on Windows.
- **`useColumnTableConfig`, `useLibraryTableConfig`, `usePlaylistTableConfig` & `useQueueTableConfig`**: persisted column choice, order, widths, density and covers of each table. The columns are defined once in `libraryColumnsModel.ts`; the queue offers a subset (`queueColumnsModel.ts`: no Plays or Rating). Its cells are `queueColumnCells.tsx`: queue-item columns render from the item and its resolved metadata, the read-only library columns (Genre, Year, BPM, …) delegate to `renderLibraryCell` when the item has a library track and show "—" otherwise. `useQueueTableConfig` reads the legacy `auralune_queue_columns_v1` flags once and saves to `auralune_queue_table`.

## Prop Builder Hooks
Builders merge domain-hook results ("managers") with values from `App`. Managers are typed as `ReturnType<typeof useXManager>`; merged values are asserted to the intersection of their sources, so every value's **type** is checked, but **completeness** is not. After changing a view's props, check that every value is still provided by a manager or by `App`; missing values are silently `undefined` at runtime (that bug class broke crossfeed, add-to-queue and restore-session before Phase 5).
- **`useAppHeaderProps`**: Assembles props for `AppHeader` (brand, main tabs, command palette and Settings buttons; destructured manager setters + `useShallowMemo`). The header stays on one line: `useTrimToFit` measures the tabs and writes what to leave out to `data-trim`, and its children hide themselves with `group-data-[trim~=…]/bar:hidden`.
- **`useBottomPlaybackDockProps`**: Assembles props for `BottomPlaybackDock` (`useShallowMemo`). The bar arranges the pieces in `components/layout/dock/` in one of three layouts (`usePlayerBarLayout`); its height is the CSS variable `--dock-height`. Title and artist links go through `useNowPlayingNavigation`.
- **`AppProviders`** (`contexts/`): runs the domain hooks (`usePreferencesDomain`, `useShellDomain`, `useDspDomain`, `usePlaybackDomain`, `useLibraryDomain`, plus `useModalManager`) and shares each as two contexts, state and actions, made by `createDomainContext`. `joinManagers` merges the hooks of a domain and does not compile when two of them return the same name.
- **Hosts** (`layout/shell/`, `layout/viewHosts/`, `modals/hosts/`): read the contexts and pass typed props to one view, bar or dialog. View hosts load together with their view.
- **`usePlaylistPlayback`**: plays, shuffles or queues a whole playlist from its card. **`useLibraryNavigation`** (`contexts/`) opens an album or artist in the library from any view.
- **`useAppSettingsModalProps` & `useBigScreenProps`**: Put together the props of the settings tabs and of the big screen. Only `AppSettingsHost` and `BigScreenHost` call them, so they run only while that screen is open.

## Performance & Responsiveness Principles
0. **Live Playback Store (`src/state/livePlayback.ts`)**:
   - Status arrives via the `auralune://playback-status` event, position and spectrum in between via `auralune://playback-progress` (watchdog falls back to `get_status` once per second if events stop).
   - Every frame publishes `position_ms`, `spectrum`, and `volume` to `livePlayback`; React state in `App` is only updated when `shouldCommitStatus` (`src/state/statusCommit.ts`) reports a structural change (state, track, DSP, EQ, committed volume), keeping `App` idle during continuous playback and volume gestures.
   - Leaf components that draw progress/visualizers/volume read live values with `useLivePositionMs(fallback)`, `useLiveSpectrum(fallback)`, `useLiveVolume(fallback)`, or `useLiveSelector(...)` (`PlayerProgressSection`, `PlayerVolumeCluster`, `LyricsView`, `PlayerDeck`, `SpectrumVisualizer`, `DockProgress` and `DockVolumeCluster` inside `BottomPlaybackDock`, `VolumeOsd`, `BigScreenView`, `MiniPlayerWidget`, `DesktopLyricsOverlay` when open, `LoopEditorModal` when open, `TrackBookmarksModal`, `MusicAnalysisModal`, `StemProjectStudioModal`). Event handlers needing the exact position or volume call `currentPositionMs(fallback)` / `currentVolume(fallback)`. Never read `status.position_ms` for display.
   - Per-frame logic (A-B loop) runs inside the status handler in `usePlaybackController`, not in effects on `status`.
   - **`useLibraryManager` indexing & batching**: A pre-normalized `searchIndex` + `albumTextById` map (whose reference is preserved across cover-only updates) keeps search keystrokes free of per-track string normalization and `albums.find`, while incoming `auralune://album-cover-updated` events are batched every 500 ms.
1. **Two-Phase Seeking**:
   - `handleSeekPreview(pos)`: Instant 60/120 FPS UI feedback without IPC traffic while dragging (writes only to `livePlayback`, no `App` re-render). Supported across all progress sliders (`<input type="range">`) and animated `WaveformCanvas` visual styles (`smooth`, `bars`, `scrolling`, `mirror`) with pointer capture (`setPointerCapture`) and real-time hover/drag timestamp badges.
   - `handleSeekCommit(pos)`: Dispatched once on pointer/mouse/key up with `seek_with_fade` (20-48ms anti-pop micro-fade).
2. **Dual-Mode Zero-Latency & Smooth Fade Volume Control**:
   - **Post-Queue Pipeline Placement**: In GStreamer, the `volume` element is linked downstream of `queue_sink` (`... -> queue_sink -> volume -> sink`), eliminating 600ms buffer latency so volume adjustments take effect at the hardware sink within < 15ms.
   - **Instant Response Mode (`instantVolume: true`)**:
     - Slider dragging dispatches immediate 0ms initial IPC followed by display-synchronized `requestAnimationFrame` coalesced updates with trailing-edge delivery; live slider/`VolumeOsd` updates flow through `livePlayback`, committing to `App` on pointer release or backend status.
     - Backend `set_volume` operates directly on an atomic value (`< 1 µs`) and sets GStreamer property immediately.
   - **Smooth Fade Mode (`instantVolume: false`)**:
     - Backend `set_volume_smooth` runs an 8ms micro-step S-curve cosine interpolation ramp (default 120ms for jumps/mute, 60ms for slider drag) on a dedicated lightweight thread with instant generation-based cancellation.
     - Frontend animates the visual slider thumb synchronously via `requestAnimationFrame` through `livePlayback` without re-rendering `App` on intermediate frames, committing `App` state once at the end.
   - **Toggle Mute (`handleToggleMute`)**:
     - In instant mode: snaps immediately to 0 or restores previous level.
     - In smooth mode: smoothly eases out to 0 or eases in from 0 over 120ms.
3. **Interaction Guards Against Rubberbanding**:
   - `isSeekingRef` and `isVolumeInteractingRef` protect the UI state from being overwritten by delayed backend polling responses.
4. **Backend-Driven Status Cadence**:
   - The backend ticker runs every 50 ms while playing and every 250 ms while paused or stopped. It emits the full status when something changed (at least once a second) and the position and spectrum in between; the frontend does not poll.
5. **Background Visualizer Optimization**:
   - `SpectrumVisualizer` and `AnimeAmbienceFX` listen for `document.hidden` and pause animation loops when minimized or hidden.
6. **Canvas & Animation Budgets**:
   - Every animation runs on `useFrameLoop` / `useCanvasLoop` with a `maxFps` cap sized to its data: `SpectrumVisualizer` 60, `VuMeterWidget`, the tape deck reels and `AnimeAmbienceFX` 30. Never add a raw `requestAnimationFrame` loop; motion is `dt`-based so it looks the same at any cap.
   - `WaveformCanvas` resolves its CSS colours once per prop/theme change (a `MutationObserver` on the root `style`) and renders the `smooth` / `bars` / `mirror` bodies once into two offscreen layers ([`waveformLayers.ts`](../../src/components/player/waveformLayers.ts)); a progress tick blits them with a clip at the playhead (bars snap to the gap after the last played bar) and draws only the playhead, hover and A-B overlays. `scrolling` is cached the same way (`renderScrollLayers` / `blitScrollLayers`): its played and unplayed strips (480 bars wide, independent of the canvas width) are drawn once per track, height or colour change, and a tick blits only the visible window, snapped to whole device pixels.
   - `SpectrumVisualizer` is a thin shell over [`components/player/spectrum/`](../../src/components/player/spectrum/): `modeRegistry.ts` (cycle order, legacy-id migration), one drawer per mode in `modes/`, and a per-component `VisualizerRuntime` (scratch `Float32Array`s, column ballistics, a 20 Hz band history, cached offscreen `<canvas>` layers, onset detector, seeded RNG, spark pool) so warm frames do not allocate. The backend sends 32 bands per channel (stereo, 64 values) at 20 Hz.
   - No per-frame `shadowBlur`: glows are a wider translucent stroke (spectrum modes) or a cached radial sprite (`AnimeAmbienceFX`). The tape deck rotates HTML wrappers with a CSS `transform` (compositor-only) instead of SVG `transform` attributes.
   - `vinylSimulator` suspends its `AudioContext` 500 ms after fading out and reuses pre-generated crackle impulses through one band-pass/gain chain (only the single-use buffer source is created per crackle).
   - Avoid `backdrop-blur` over animating content or on repeated elements (modal backdrop, album tile badges, sticky table headers); use a solid translucent `bg-*`. Long lists mount progressively or virtualise: `LibraryArtistsView` (`useProgressiveCount` + `content-visibility:auto` + lazy `<img>` covers), `QueueDrawer` (`useVirtualScroll` on its own scroller, fixed 92 px row stride), `LyricsView` (memoised `LyricLineRow`, romaji computed once per lyrics load).

## UI Components & Lazy Loaded Modals (`src/components`)
- **Modals & Views**: All modal dialogs in `AppModalsContainer.tsx` (`<React.Suspense fallback={null}>`) and `AppSettingsHost`, `BigScreenHost` and `OnboardingHost` in `AppShell.tsx` (`<Suspense fallback={null}>`, with every settings tab except the changelog statically imported into the settings chunk) are conditionally mounted only while open (`{isOpen && <Modal ... />}`) and loaded via `React.lazy()` so closed dialogs (and the embedded changelog) neither run hooks nor load lazy JS chunks at startup. In [`MainContentRouter.tsx`](../../src/components/layout/MainContentRouter.tsx), all seven routed views (`PlayerView`, `LibraryView`, `DspStudioView`, `PlaylistsView`, `StemProjectsLibraryView`, `RadioView`, and `StatsDashboardView`) are lazy-loaded on demand under `<Suspense fallback={<ViewLoadingSkeleton … />}>`.
- **Layout & Player Components**: `QueueDrawer`, `BottomPlaybackDock`, `LibraryView` and `PlayerView` are wrapped with `React.memo` and get stable values from their hosts. `AppModalsContainer` reads only the dialog state, so it does not render while music plays.

## Styling (Tailwind CSS v4)

- **Entry**: `src/index.css` imports Tailwind and three partials: `styles/theme.css` (runtime theme defaults on `:root`, bridged to utilities with `@theme inline`; type, tracking, breakpoint and motion scales), `styles/base.css` (element defaults in `@layer base`) and `styles/utilities.css` (`label-caps`, `skeleton-shimmer`, `anime-*` components; `bg-accent-gradient`, `range-fill`, `bg-modal` utilities).
- **Theme**: `useThemeManager` rewrites `--bg-*`, `--accent-*`, `--text-*` on `<html>`; utilities such as `text-fg-muted` or `bg-accent-pink/15` read them live, so a theme switch needs no re-render.
- **Primitives**: `components/ui/` — `ModalShell` (every dialog: semantics, Escape, backdrop, z-index layer) and `Callout`. Merge conditional classes with `cn()` (`utils/cn.ts`); pass runtime CSS variables with `cssVars()`.
- **Inline styles** are for runtime values only (live progress, playback-driven transforms, per-item colours, canvas sizes) and for a few hand-drawn artwork gradients (turntable, tape deck, big screen).
- Full conventions: the `tailwind-v4` skill (`skills/frontend/tailwind-v4/SKILL.md`).

## IPC Layer (`src/api`)
- [`api/ipc.ts`](../../src/api/ipc.ts): the only `invoke` the app may use. Accepts only `CommandName` (generated union of registered commands), rethrows every failure as `IpcError { code, command, message }` (`String(err)` returns the plain message). Helpers: `errorMessage(e)`, `isIpcError(e, code?)`.
- [`api/commands.generated.ts`](../../src/api/commands.generated.ts): generated by `npm run gen:commands` from `generate_handler!` in `lib.rs`. Never edit by hand; `ipc_contract_test.rs` fails when it is stale.
- [`api/settings.ts`](../../src/api/settings.ts): `getSetting(key)` / `setSetting(key, value)` over a closed `SettingKey` union. Add new keys to `SETTING_KEYS`. For the first 5 s of a window all reads share one `get_all_app_settings` request.
- oxlint `no-restricted-imports` forbids importing `invoke` from `@tauri-apps/api/core` outside `src/api/`, `src/test/` and test files.
- Tests: `src/test/setup.ts` globally mocks `@tauri-apps/api/core`; import the shared mock with `import { invokeMock } from '../test/ipcMock'` (reset to resolve `undefined` before each test). Do not add per-file `vi.mock('@tauri-apps/api/core')` blocks.

## Type Contracts (`src/types`)
- `queue.ts`: `QueueItem`, `PlaybackQueue`.
- `playlist.ts`: `Playlist`.
- `theme.ts`: `ThemeTokens`, `Theme`.
- `equalizer.ts`: `EqualizerPreset`, `EQUALIZER_BANDS`.
- `player.ts`: `DspEngineType`, `DEFAULT_PLAYBACK_STATUS`; re-exports `TrackRecord`/`AlbumRecord` (from `library.ts`), `PlaybackStatus`/`DspCapabilities` (from `playback.ts`) and `AudioCard` (from `audioDevices.ts`). Define each backend contract **once**, in its domain module.
- `navigation.ts`: `MainTabType` (routed views), `SettingsRedirectTab`, `AppTab`, `SettingsTab`, `isMainTab()`.
- `analysis.ts`: `TrackKeyBpm`, `ChordSegment`, `AiModelInfo`.
- `utils/chordChart.ts`: `groupByBar(cells, bpm)` also splits any cell longer than one bar (legacy data) using `60000/bpm*4`; `ChordOverview` takes `durationMs` to span the whole track.

## DSP & Audio Math Utilities (`src/utils`)
- `parametricEqMath.ts`: Biquad filter transfer functions, frequency response curves, safe preamp calculations.
- `graphicEqResponse.ts`: Frequency response of the engine's 10-band graphic EQ (GStreamer `equalizer-10bands`: low shelf, eight peaks, high shelf), ported from `gstiirequalizer.c`. It draws the live curve and the preset thumbnails. `graphicEqResponse.test.ts` and `crates/audio-engine/tests/it/graphic_eq_response_test.rs` share one golden table measured on the real element, so neither side can drift alone.
- `graphicEqMatch.ts`: Fits the ten engine gains to an AutoEQ profile (peaking filters, Q 1.41) with damped least squares over 30 Hz to 16 kHz, because the engine's first and last bands are shelves. It also recomputes the clipping-protection preamp.
- `eqPresetGroups.ts`: Splits graphic EQ presets into gallery sections (basic, genre, voice, headphone, AutoEQ).
- `autoEqDatabase.ts`: Types and the lazy loader of the built-in AutoEQ catalog, `src/data/autoeq/bundle.json` (generated by `npm run autoeq:generate` from the AutoEq project's `FixedBandEQ.txt` files, one best profile per model, with the measurement source and the upstream commit). The online catalog lives in Rust (`metadata::autoeq`).
- `harmonicMixing.ts`: Camelot wheel harmonic key matching and musical transposition algorithms.
- `vinylSimulator.ts`: Real-time vinyl record simulation (surface noise, crackles, wow & flutter).
- `soundscapeAudio.ts`: Procedural ambient soundscapes (rain, thunder, cafe, waves, night ambient).
- `romaji.ts`: Transliterates Japanese Kanji, Hiragana, and Katakana titles into Latin Romaji.
- `timeFormat.ts`: Time formatters (`formatTime`, `formatTimeMs`, `parseTimeToMs`).
- `fileSizeFormat.ts`: Human-readable byte formatting (`formatBytes`).
- `fmt.ts`: `fmt(template, ...args)` fills `{0}`, `{1}` … in translation strings. Never chain `.replace('{0}', …)` (it only replaces the first occurrence and treats `$&` specially).
- `shortcutBindings.ts`: The shortcut model. `SHORTCUT_ACTIONS` lists every global shortcut (id, category, default keys, `fixed` for Esc and Ctrl+K, label from the locale); a key combination is a `Binding` `{ code, mod, shift, alt }` matched by the physical key (`e.code`), so letters work on every layout, and defaults may add `chars` (matched against `e.key`) so `?`, `+`, `[` keep working where the layout puts them elsewhere. `matchAction` tries exact matches first, then tolerant ones (Shift on letters and arrows, Shift/Ctrl on the volume arrows). A user's choice replaces all of an action's defaults with one combination; `resolveBindings` drops unknown, fixed, unreadable and clashing entries, and `findConflict`, `bindingFromEvent`, `formatBinding` serve the editor. Pure and tested in `shortcutBindings.test.ts`.
- Components must use these formatters rather than local copies.

## Internationalization (`src/locales` & `src/i18n.ts`)
Standalone JSON translation dictionaries in `src/locales/`:
- 🇬🇧 English (`en.json`) — statically bundled as the startup default and fallback
- 🇵🇱 Polish (`pl.json`) — loaded lazily via `loadLocale('pl')`
- 🇩🇪 German (`de.json`) — loaded lazily via `loadLocale('de')`
- 🇫🇮 Finnish (`fi.json`) — loaded lazily via `loadLocale('fi')`
- 🏛️ Latin (`la.json`) — loaded lazily via `loadLocale('la')`

`useAppBootstrap` and `LanguageSelector` await `loadLocale(lang)` before committing the selected language so only the active language dictionary is fetched and parsed into memory. `i18n.test.ts` checks that every English key exists in every language and verifies `loadLocale` caching/fallback; `i18n.parity.test.ts` checks the reverse (no stale keys) and that each message has the same `{n}` placeholders as English (required by `fmt`).

## Adding a new modal dialog

1. Add an `isMyModalOpen` / `setIsMyModalOpen` state pair (and any payload state) to [`src/hooks/useModalManager.ts`](../../src/hooks/useModalManager.ts) and return it.
2. Create your modal component under `src/components/modals/MyNewModal.tsx` and wrap its content in `<ModalShell onClose={…}>` from `components/ui` (pick a `layer` if it opens above another modal).
3. Export it in `src/components/modals/index.ts`.
4. Add a host to the matching file in [`components/modals/hosts/`](../../src/components/modals/hosts/): it lazy-loads the modal (`React.lazy`) and reads its values from the app contexts.
5. Render `{modals.isMyModalOpen && <MyModalHost />}` in [`AppModalsContainer.tsx`](../../src/components/modals/AppModalsContainer.tsx), and open it with `useModalActions().setIsMyModalOpen(true)`.

## Changelog entries

Rules for tone and humanization live in [`CHANGELOG.md`](../../CHANGELOG.md); full workflow commands live in [`agent-pipelines.md`](agent-pipelines.md).

1. **During Active Development (on `dev`)**:
   - Rewrite user-facing changes in plain, non-technical language for listeners and append them to the active `"isDev": true` block in [`src/data/changelog.json`](../../src/data/changelog.json) using `npm run changelog:add`.
   - `ChangelogView.tsx` reads `buildInfo?.channel` (or `-dev` version fallback) so `dev` builds show the active `"isDev": true` entry with a `DEV BUILD` badge, while `stable` builds filter it out.
2. **On Release (`npm run changelog:promote`)** (see [`docs/RELEASING.md`](../RELEASING.md)):
   - Promote the active `isDev` block via `npm run changelog:promote -- X.Y.Z "Codename"` (clears `isDev`, sets `isLatest: true`, clears `isLatest` from older versions).
   - Ensure every item matches `ChangelogRelease` / `ChangelogItem`:
     ```json
     {
       "version": "1.1.6",
       "codename": "Release Codename",
       "date": "YYYY-MM-DD",
       "author": "Author Name",
       "isLatest": true,
       "added": [
         {
           "en": "Feature description",
           "pl": "Opis funkcji"
         }
       ],
       "changed": [],
       "fixed": []
     }
     ```
   - **Never hardcode entries into `ChangelogView.tsx`**: `ChangelogView.tsx` consumes `changelog.json`, filters by channel, paginates, and localizes automatically.
   - Run `npm run changelog:validate`, `vitest run src/views/changelog/ChangelogView.test.tsx`, `vitest run scripts/changelog.test.mjs`, and `vitest run src/i18n.test.ts`.

