// What the scenes do in the running app, in the words of its user interface.

import { readFileSync } from 'node:fs';

const LOCALE = new URL('../../src/locales/en.json', import.meta.url);

export class App {
  constructor(driver, scale) {
    this.driver = driver;
    this.scale = scale;
    this.loc = JSON.parse(readFileSync(LOCALE, 'utf8'));
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Changes preferences as another window of the app would, so the open views follow at once. */
  setPrefs(prefs) {
    return this.driver.run((entries) => {
      for (const [key, newValue] of Object.entries(entries)) {
        localStorage.setItem(key, newValue);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
      }
    }, prefs);
  }

  waitForElement(selector) {
    return this.driver.waitFor(selector, (css) => document.querySelector(css) !== null, { args: [selector] });
  }

  /** Waits until fonts and visible pictures are there and transitions had time to end. */
  async settle() {
    // Scrolling and new views can bring something under the pointer, so it leaves every time.
    await this.driver.movePointer(3, 3);
    await this.driver.movePointer(1, 1);
    await this.driver.waitFor('fonts and covers', () => {
      const visible = [...document.images].filter((image) => image.checkVisibility() && image.getBoundingClientRect().top < innerHeight);
      return document.fonts.status === 'loaded' && visible.every((image) => image.complete);
    });
    await this.sleep(900);
  }

  /** Skips the first-run setup and sets what every picture shares. */
  async prepare() {
    await this.driver.waitFor('the app', () => window.__TAURI_INTERNALS__ && document.querySelector('#root')?.childElementCount);
    const origin = await this.driver.run(() => location.origin);
    if (origin.includes('127.0.0.1')) throw new Error('This is a `tauri dev` build, which needs Vite. Run again without --no-build.');
    const year = new Date().getFullYear();
    await this.setPrefs({
      auralune_onboarding_completed: 'true',
      auralune_stats_range: JSON.stringify({ preset: 'all_time', year, month: 1 }),
    });
    await this.analyzeQueue();
    await this.driver.command('POST', '/refresh');
    await this.waitForElement('nav button[aria-current="page"]');
  }

  /** Finds the tempo and key of songs that have none, which the app does not do while music plays. */
  async analyzeQueue() {
    await this.driver.waitFor('the queue', async () => {
      const { invoke } = window.__TAURI_INTERNALS__;
      const { items } = await invoke('get_queue');
      if (items.length === 0) return false;
      await Promise.all(items.map((item) => invoke('detect_track_key_bpm', { path: item.uri, trackId: item.track_id })));
      return true;
    });
  }

  /** Repeats entry `index` of the queue from `startMs`, by default a quarter into the song. */
  async play(index, startMs) {
    const item = await this.driver.waitFor('the song', async (i) => (await window.__TAURI_INTERNALS__.invoke('get_queue')).items[i], { args: [index] });
    await this.driver.invoke('play_queue_index', { index });
    await this.driver.invoke('set_loop_mode', { mode: 'Track' });
    await this.rewind(startMs ?? item.duration_ms / 4);
    return item;
  }

  async rewind(positionMs) {
    this.startMs = Math.round(positionMs);
    await this.driver.waitFor('playback', async () => {
      const status = await window.__TAURI_INTERNALS__.invoke('get_status');
      return !status.is_loading;
    });
    await this.driver.invoke('seek', { positionMs: this.startMs });
    await this.driver.invoke('play');
  }

  async clickButton(label) {
    await this.driver.waitFor(`the button "${label}"`, (text) => {
      const button = [...document.querySelectorAll('button')].find(
        (b) => b.checkVisibility() && (b.textContent.trim() === text || b.title === text || b.ariaLabel === text),
      );
      button?.click();
      return button !== undefined;
    }, { args: [label] });
  }

  /** Opens a main view by the tooltip of its tab. */
  async openTab(name) {
    const title = this.loc.nav[name];
    await this.driver.waitFor(`the tab "${title}"`, (text) => {
      const tab = [...document.querySelectorAll('nav button')].find((button) => button.title === text);
      tab?.click();
      return tab?.getAttribute('aria-current') === 'page';
    }, { args: [title] });
    await this.driver.run(() => document.querySelector('main').scrollTo(0, 0));
  }

  async openPlayer() {
    await this.openTab('nowPlaying');
    await this.rewind(this.startMs);
    // The visualizer and meters need a moment of music.
    await this.sleep(1500);
  }

  async openLibrary() {
    await this.openTab('library');
    await this.driver.waitFor('the tracks', () => document.querySelectorAll('main img').length > 5);
  }

  async openStats(tab) {
    await this.setPrefs({ auralune_stats_tab: tab });
    await this.openTab('stats');
    await this.waitForElement('main [role="tabpanel"] h4, main [role="tabpanel"] h3');
  }

  async openLibraryStats() {
    // The formats come from the full track list, which the app loads for the list of artists.
    await this.openLibrary();
    await this.clickButton(this.loc.library.artists);
    await this.openStats('library');
    await this.driver.waitFor('the formats', (text) => {
      const heading = [...document.querySelectorAll('[role="tabpanel"] h4')].find((h) => h.textContent.trim() === text);
      return heading && heading.parentElement.textContent.trim() !== text;
    }, { args: [this.loc.stats.formatsInLibrary] });
  }

  /** Scrolls to the stats panel with this heading and returns its place in the screenshot. */
  async panel(title) {
    const rect = await this.driver.waitFor(`the panel "${title}"`, (text) => {
      const heading = [...document.querySelectorAll('[role="tabpanel"] h3')].find((h) => h.textContent.trim() === text);
      if (!heading) return null;
      let panel = heading;
      while (panel.parentElement.getAttribute('role') !== 'tabpanel') panel = panel.parentElement;
      panel.scrollIntoView({ block: 'center' });
      const { x, y, width, height } = panel.getBoundingClientRect();
      return { x, y, width, height };
    }, { args: [title] });
    return toPixels(rect, this.scale);
  }

  press(code, key = code) {
    return this.driver.run((c, k) => {
      document.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: k, bubbles: true, cancelable: true }));
    }, code, key);
  }

  countDialogs() {
    return this.driver.run(() => document.querySelectorAll('[role="dialog"]').length);
  }

  async closeDialogs() {
    for (let open = await this.countDialogs(); open > 0; open -= 1) await this.press('Escape');
    await this.driver.waitFor('the dialogs to close', () => document.querySelector('[role="dialog"]') === null, { timeout: 5000 });
  }

  /** Throws when something covers the view, or when a scene lost the dialog it is about. */
  async assertDialogs(expected) {
    const open = await this.countDialogs();
    if (open !== expected) throw new Error(`${open} dialogs are open instead of ${expected}`);
  }

  async openBigScreenLyrics() {
    const { title, artist, album, uri, duration_ms: duration } = await this.play(this.lyricsIndex, 0);
    const lyrics = await this.driver.invoke('get_lyrics', { trackPath: uri, title, artist, album, durationSec: duration / 1000 });
    const lines = (lyrics?.lines ?? []).filter((line) => line.text?.trim() && line.time_ms > 0);
    if (lines.length < 4) throw new Error(`No synced lyrics for "${title}"`);
    await this.press('F11');
    // The view opens with its controls, which leave when the pointer rests.
    await this.sleep(3000);
    await this.rewind(lines[Math.floor(lines.length / 3)].time_ms + 300);
    await this.waitForElement('[aria-current="true"]');
    await this.sleep(1200);
  }
}

/** CSS pixels to the pixels of a screenshot; it never reaches past the element. */
export function toPixels({ x, y, width, height }, scale) {
  const left = Math.ceil(x * scale);
  const top = Math.ceil(y * scale);
  return { x: left, y: top, width: Math.floor((x + width) * scale) - left, height: Math.floor((y + height) * scale) - top };
}
