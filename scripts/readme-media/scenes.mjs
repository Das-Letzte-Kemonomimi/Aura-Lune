// Every picture of the README: what is on screen and which part of it is kept.
//
// `prefs` are `localStorage` preferences of the app. `needs`: a `library` on this computer, or
// synced `lyrics` for some song. `dialogs`: how many are open in the picture. A scene returns the area to keep; nothing means the whole window.

/** Set before every scene, so that none depends on the one before it. */
export const COMMON_PREFS = { auralune_ambience_mode: 'off' };

const deck = (mode, visualizer, extra = {}) => ({
  auralune_nowplaying_visual_mode: mode,
  auralune_visualizer_mode: visualizer,
  ...extra,
});

const EQ_BANDS = [
  ['low-shelf', 60, 4.5, 0.7],
  ['peak', 180, -2.5, 1.1],
  ['peak', 650, 1.5, 1.4],
  ['peak', 2400, -3.5, 2],
  ['peak', 5200, 3, 1.6],
  ['high-shelf', 10_500, 4, 0.7],
].map(([filter_type, freq, gain_db, q], i) => ({ id: `demo-${i}`, filter_type, freq, gain_db, q, enabled: true }));

/** One panel of a tab of the stats page, found by its heading. */
const statsPanel = (tab, title) => async (app) => {
  await app.openStats(tab);
  return app.panel(app.loc.stats[title]);
};

export const SCENES = [
  {
    id: 'demo_nowplaying',
    seconds: 8,
    prefs: deck('turntable', 'aqua_bars', { auralune_ambience_mode: 'sakura' }),
    show: (app) => app.openPlayer(),
  },
  {
    id: 'demo_visualizers',
    seconds: 10,
    prefs: deck('tape', 'starfield'),
    show: (app) => app.openPlayer(),
    during: async (app) => {
      for (const mode of ['aqua_bars', 'feedback_warp', 'plasma', 'particles']) {
        await app.sleep(2000);
        await app.setPrefs({ auralune_visualizer_mode: mode });
      }
    },
  },
  { id: 'player_vinyl', prefs: deck('turntable', 'synthwave'), show: (app) => app.openPlayer() },
  { id: 'player_tape', prefs: deck('tape', 'starfield'), show: (app) => app.openPlayer() },
  { id: 'library', needs: 'library', show: (app) => app.openLibrary() },
  {
    id: 'dsp_studio',
    show: async (app) => {
      await app.driver.invoke('set_dsp_engine', { engine: 'RubberBand' });
      await app.driver.invoke('set_pitch', { semitones: 2 });
      await app.driver.invoke('set_tempo', { tempoRatio: 1.15 });
      await app.openTab('dsp');
    },
    after: async (app) => {
      await app.driver.invoke('reset_dsp');
      await app.driver.invoke('set_dsp_engine', { engine: 'Bypass' });
    },
  },
  {
    id: 'peq',
    dialogs: 1,
    show: async (app) => {
      await app.driver.invoke('set_parametric_eq_state', { eqState: { enabled: true, preamp_db: -4.5, bands: EQ_BANDS } });
      await app.openTab('dsp');
      await app.clickButton(app.loc.dsp.peqStudioBtn);
      await app.waitForElement('[role="dialog"] svg path');
    },
    after: async (app) => {
      await app.closeDialogs();
      await app.driver.invoke('set_parametric_eq_state', { eqState: { enabled: false, preamp_db: 0, bands: [] } });
    },
  },
  { id: 'stats_overview', needs: 'library', show: (app) => app.openStats('overview') },
  { id: 'stats_listening_rhythm', needs: 'library', show: statsPanel('rhythm', 'weekHeatLabel') },
  { id: 'stats_heatmap_year', needs: 'library', show: statsPanel('rhythm', 'calendarLabel') },
  { id: 'stats_tempo_keys', needs: 'library', show: statsPanel('sound', 'tempoKeysTitle') },
  { id: 'stats_genres_eras', needs: 'library', show: statsPanel('sound', 'musicTitle') },
  { id: 'stats_audio_quality', needs: 'library', show: statsPanel('sound', 'audioTitle') },
  { id: 'stats_library', needs: 'library', show: (app) => app.openLibraryStats() },
  {
    // Last, because it plays another song.
    id: 'bigscreen_lyrics',
    needs: 'lyrics',
    prefs: deck('turntable', 'aqua_bars', { auralune_bigscreen_side_panel: 'lyrics', auralune_bigscreen_pin_hud: 'false' }),
    show: (app) => app.openBigScreenLyrics(),
  },
];

/** Scenes chosen with `--only`: ids, with `*` for any text. */
export function selectScenes(only, scenes = SCENES) {
  if (!only) return scenes;
  const patterns = only.split(',').map((text) => text.trim()).filter(Boolean);
  const matches = (pattern, id) => new RegExp(`^${pattern.split('*').map(RegExp.escape).join('.*')}$`).test(id);
  const unknown = patterns.filter((pattern) => !scenes.some(({ id }) => matches(pattern, id)));
  if (unknown.length > 0 || patterns.length === 0) throw new Error(`No picture is called ${unknown.join(', ') || `"${only}"`}. See --list.`);
  return scenes.filter(({ id }) => patterns.some((pattern) => matches(pattern, id)));
}
