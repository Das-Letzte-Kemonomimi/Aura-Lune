import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useHotkeysManager, type UseHotkeysManagerProps } from './useHotkeysManager';
import { useShortcutBindings } from './useShortcutBindings';
import { HIDDEN_NAV_TABS_KEY } from './useNavTabs';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';
import { getTranslations, loadLocale } from '../i18n';
import { gainToPosition, positionToGain } from '../utils/volumeCurve';

/** A full set of hotkey props made of spies; pass what a test needs to control. */
function makeProps(overrides: Partial<UseHotkeysManagerProps> = {}) {
  return {
    statusRef: { current: { ...DEFAULT_PLAYBACK_STATUS } },
    handlePlayPause: vi.fn(),
    handleNext: vi.fn(),
    handlePrevious: vi.fn(),
    handleSeek: vi.fn(),
    handleVolumeChange: vi.fn(),
    handleToggleMute: vi.fn(),
    volumeCurve: 'cubic' as const,
    handleToggleShuffle: vi.fn(),
    handleCycleLoopMode: vi.fn(),
    handlePitchChange: vi.fn(),
    handleTempoChange: vi.fn(),
    handleResetDsp: vi.fn(),
    toggleMiniPlayer: vi.fn(),
    setIsBigScreen: vi.fn(),
    setIsSettingsOpen: vi.fn(),
    setIsQueueOpen: vi.fn(),
    setIsQuickLoadOpen: vi.fn(),
    setShowPlaylistModal: vi.fn(),
    setIsScanFolderOpen: vi.fn(),
    setIsShortcutsModalOpen: vi.fn(),
    setIsCommandPaletteOpen: vi.fn(),
    handleToggleLyrics: vi.fn(),
    handleShowQueue: vi.fn(),
    handleNextVisualizer: vi.fn(),
    setLoopPointA: vi.fn(),
    setLoopPointB: vi.fn(),
    setActiveTab: vi.fn(),
    handleIncreaseScale: vi.fn(),
    handleDecreaseScale: vi.fn(),
    handleResetScale: vi.fn(),
    formatVolumeValue: (vol: number) => `${Math.round(vol * 100)}%`,
    showMessage: vi.fn(),
    loc: getTranslations('en'),
    librarySearchInputRef: { current: null },
    ...overrides,
  } satisfies UseHotkeysManagerProps;
}

function press(code: string, key: string, mods: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { code, key, ...mods }));
}

function renderHotkeys(overrides: Partial<UseHotkeysManagerProps> = {}) {
  const props = makeProps(overrides);
  const view = renderHook(() => useHotkeysManager(props));
  return { props, ...view };
}

describe('useHotkeysManager', () => {
  beforeEach(() => localStorage.clear());
  // Unmount every hook, so its window listener does not answer the next test's keys.
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('triggers play/pause on Space keydown when not in input field', () => {
    const { props } = renderHotkeys();
    press('Space', ' ');
    expect(props.handlePlayPause).toHaveBeenCalledTimes(1);
  });

  it('triggers next/previous on ArrowRight/ArrowLeft with ctrlKey', () => {
    const { props } = renderHotkeys();

    press('ArrowRight', 'ArrowRight', { ctrlKey: true });
    expect(props.handleNext).toHaveBeenCalledTimes(1);

    press('ArrowLeft', 'ArrowLeft', { ctrlKey: true });
    expect(props.handlePrevious).toHaveBeenCalledTimes(1);
    expect(props.handleSeek).not.toHaveBeenCalled();
  });

  it('uses the latest translations, formatter and handlers after a re-render', async () => {
    // Regression: a listener registered with an empty dependency list froze the values from the first render.
    const firstNotify = vi.fn();
    const latestNotify = vi.fn();
    const latestVolumeChange = vi.fn();
    const pl = await loadLocale('pl');
    const statusRef = { current: { ...DEFAULT_PLAYBACK_STATUS, volume: 1.0 } };

    const { rerender } = renderHook((props: UseHotkeysManagerProps) => useHotkeysManager(props), {
      initialProps: makeProps({ statusRef, showMessage: firstNotify }),
    });

    rerender(
      makeProps({
        statusRef,
        handleVolumeChange: latestVolumeChange,
        formatVolumeValue: (vol: number) => `${(20 * Math.log10(vol)).toFixed(1)} dB`,
        showMessage: latestNotify,
        loc: pl,
      }),
    );

    press('ArrowDown', 'ArrowDown');

    expect(firstNotify).not.toHaveBeenCalled();
    // One step down from full is 98% of the slider on the cubic curve.
    expect(latestVolumeChange).toHaveBeenCalledWith(positionToGain(0.98, 'cubic'));
    expect(latestNotify).toHaveBeenCalledWith(pl.notifications.volumeMsg.replace('{0}', '-0.5 dB'));
  });

  function renderWithVolume(volume: number, volumeCurve: 'cubic' | 'db-linear' = 'cubic') {
    return renderHotkeys({ statusRef: { current: { ...DEFAULT_PLAYBACK_STATUS, volume } }, volumeCurve }).props;
  }

  it.each([
    [{}, 0.52],
    [{ shiftKey: true }, 0.505],
    [{ ctrlKey: true }, 0.55],
  ])('ArrowUp with %o steps the slider position to %f', (mods, expected) => {
    const props = renderWithVolume(positionToGain(0.5, 'cubic'));
    press('ArrowUp', 'ArrowUp', mods);
    expect(gainToPosition(vi.mocked(props.handleVolumeChange).mock.lastCall![0], 'cubic')).toBeCloseTo(expected, 9);
  });

  it('ArrowDown follows the dB-linear curve and stops at mute', () => {
    const props = renderWithVolume(positionToGain(0.01, 'db-linear'), 'db-linear');
    press('ArrowDown', 'ArrowDown');
    expect(props.handleVolumeChange).toHaveBeenCalledWith(0);
  });

  it('M toggles mute through handleToggleMute instead of jumping to full volume', () => {
    const props = renderWithVolume(0);
    press('KeyM', 'm');
    expect(props.handleToggleMute).toHaveBeenCalledTimes(1);
    expect(props.handleVolumeChange).not.toHaveBeenCalled();
    expect(props.showMessage).toHaveBeenCalledWith(props.loc.notifications.unmutedMsg);
  });

  it('does not hijack modifier chords or <select> elements for bare hotkeys', () => {
    const props = renderWithVolume(0.5);
    press('KeyT', 't', { ctrlKey: true });
    press('KeyS', 's', { ctrlKey: true });
    press('Digit1', '1', { ctrlKey: true });
    expect(props.handleToggleLyrics).not.toHaveBeenCalled();
    expect(props.handleToggleShuffle).not.toHaveBeenCalled();
    expect(props.setActiveTab).not.toHaveBeenCalled();

    const select = document.createElement('select');
    document.body.appendChild(select);
    select.focus();
    press('Space', ' ');
    expect(props.handlePlayPause).not.toHaveBeenCalled();
    select.remove();
  });

  it.each([
    ['KeyT', 't', 'handleToggleLyrics'],
    ['KeyQ', 'q', 'handleShowQueue'],
    ['KeyV', 'v', 'handleNextVisualizer'],
  ] as const)('%s reaches its Now Playing action', (code, key, handler) => {
    const { props } = renderHotkeys();
    press(code, key);
    expect(props[handler]).toHaveBeenCalledTimes(1);
  });

  describe('seeking', () => {
    it('seeks 5 s and reports the new position in the user’s language', async () => {
      const pl = await loadLocale('pl');
      const { props } = renderHotkeys({
        statusRef: { current: { ...DEFAULT_PLAYBACK_STATUS, position_ms: 10_000, duration_ms: 60_000 } },
        loc: pl,
      });

      press('ArrowRight', 'ArrowRight');
      expect(props.handleSeek).toHaveBeenLastCalledWith(15_000);
      expect(props.showMessage).toHaveBeenLastCalledWith(pl.notifications.seekForwardMsg.replace('{0}', '0:15'));

      press('ArrowLeft', 'ArrowLeft');
      expect(props.handleSeek).toHaveBeenLastCalledWith(5_000);
      expect(props.showMessage).toHaveBeenLastCalledWith(pl.notifications.seekBackMsg.replace('{0}', '0:05'));
    });

    it('stays inside the track', () => {
      const { props } = renderHotkeys({
        statusRef: { current: { ...DEFAULT_PLAYBACK_STATUS, position_ms: 2_000, duration_ms: 3_000 } },
      });
      press('ArrowRight', 'ArrowRight');
      expect(props.handleSeek).toHaveBeenLastCalledWith(3_000);
      press('ArrowLeft', 'ArrowLeft');
      expect(props.handleSeek).toHaveBeenLastCalledWith(0);
    });
  });

  describe('default keys', () => {
    it.each([
      ['F2', 'miniPlayer', ['F2', 'F2', {}]],
      ['Shift+M', 'miniPlayer', ['KeyM', 'M', { shiftKey: true }]],
      ['S', 'handleToggleShuffle', ['KeyS', 's', {}]],
      ['Shift+S', 'handleToggleShuffle', ['KeyS', 'S', { shiftKey: true }]],
      ['L', 'handleCycleLoopMode', ['KeyL', 'l', {}]],
      ['N', 'handleNext', ['KeyN', 'n', {}]],
      ['P', 'handlePrevious', ['KeyP', 'p', {}]],
      ['0', 'handleResetDsp', ['Digit0', '0', {}]],
      ['Ctrl+=', 'handleIncreaseScale', ['Equal', '=', { ctrlKey: true }]],
      ['Ctrl+-', 'handleDecreaseScale', ['Minus', '-', { ctrlKey: true }]],
      ['Ctrl+0', 'handleResetScale', ['Digit0', '0', { ctrlKey: true }]],
      ['C', 'clearLoop', ['KeyC', 'c', {}]],
    ] as const)('%s', (_name, target, [code, key, mods]) => {
      const { props } = renderHotkeys();
      press(code, key, mods);
      if (target === 'miniPlayer') expect(props.toggleMiniPlayer).toHaveBeenCalledTimes(1);
      else if (target === 'clearLoop') {
        expect(props.setLoopPointA).toHaveBeenCalledWith(null);
        expect(props.setLoopPointB).toHaveBeenCalledWith(null);
      } else expect(props[target]).toHaveBeenCalledTimes(1);
    });

    it('steps pitch and tempo', () => {
      const { props } = renderHotkeys({
        statusRef: { current: { ...DEFAULT_PLAYBACK_STATUS, pitch_semitones: 2, tempo_ratio: 1.0 } },
      });
      press('BracketLeft', '[');
      expect(props.handlePitchChange).toHaveBeenLastCalledWith(1);
      press('BracketRight', ']');
      expect(props.handlePitchChange).toHaveBeenLastCalledWith(3);
      press('Minus', '-');
      expect(props.handleTempoChange).toHaveBeenLastCalledWith(0.95);
      press('Equal', '+', { shiftKey: true });
      expect(props.handleTempoChange).toHaveBeenLastCalledWith(1.05);
    });

    it('? opens the shortcuts window even when the layout puts it on another key', () => {
      const { props } = renderHotkeys();
      press('Digit7', '?', { shiftKey: true });
      expect(props.setIsShortcutsModalOpen).toHaveBeenCalledTimes(1);
    });

    it('Ctrl+, opens Settings', () => {
      const { props } = renderHotkeys();
      press('Comma', ',', { ctrlKey: true });
      expect(props.setIsSettingsOpen).toHaveBeenCalledWith(true);
    });

    it('Escape still closes the windows', () => {
      const { props } = renderHotkeys();
      press('Escape', 'Escape');
      expect(props.setIsBigScreen).toHaveBeenCalledWith(false);
      expect(props.setIsSettingsOpen).toHaveBeenCalledWith(false);
      expect(props.setIsShortcutsModalOpen).toHaveBeenCalledWith(false);
    });

    it('leaves Escape to an input method that is composing text', () => {
      const { props } = renderHotkeys();
      press('Escape', 'Escape', { isComposing: true });
      expect(props.setIsSettingsOpen).not.toHaveBeenCalled();
    });

    it('ignores bare keys while typing in a text field', () => {
      const { props } = renderHotkeys();
      const field = document.createElement('input');
      document.body.appendChild(field);
      field.focus();
      press('KeyS', 's');
      expect(props.handleToggleShuffle).not.toHaveBeenCalled();
      field.remove();
    });
  });

  describe('switching views', () => {
    it('opens its view with each of the number keys', () => {
      const views = ['player', 'library', 'playlists', 'dsp', 'search', 'stem-projects', 'radio', 'stats'];
      const { props } = renderHotkeys();
      views.forEach((view, index) => {
        press(`Digit${index + 1}`, `${index + 1}`);
        expect(props.setActiveTab, view).toHaveBeenLastCalledWith(view);
      });
    });

    it('skips a view the user hid from the navigation', () => {
      localStorage.setItem(HIDDEN_NAV_TABS_KEY, 'radio,stats');
      const { props } = renderHotkeys();
      press('Digit7', '7');
      press('Digit8', '8');
      expect(props.setActiveTab).not.toHaveBeenCalled();
      press('Digit5', '5');
      expect(props.setActiveTab).toHaveBeenCalledWith('search');
    });

    it('F opens the Library search and focuses the field', () => {
      vi.useFakeTimers();
      try {
        const input = document.createElement('input');
        document.body.appendChild(input);
        const { props } = renderHotkeys({ librarySearchInputRef: { current: input } });
        press('KeyF', 'f');
        expect(props.setActiveTab).toHaveBeenCalledWith('library');
        act(() => {
          vi.advanceTimersByTime(60);
        });
        expect(document.activeElement).toBe(input);
        input.remove();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('custom keys', () => {
    it('uses a key the user chose and frees the old one', () => {
      localStorage.setItem('auralune_shortcuts', '{"nextTrack":"Alt+KeyN"}');
      const { props } = renderHotkeys();

      press('KeyN', 'n');
      expect(props.handleNext).not.toHaveBeenCalled();
      press('KeyN', 'n', { altKey: true });
      expect(props.handleNext).toHaveBeenCalledTimes(1);
    });

    it('follows a change made while the app is running', () => {
      const props = makeProps();
      const view = renderHook(() => ({ hotkeys: useHotkeysManager(props), shortcuts: useShortcutBindings() }));

      press('KeyS', 's');
      expect(props.handleToggleShuffle).toHaveBeenCalledTimes(1);

      act(() => view.result.current.shortcuts.setBinding('shuffle', { code: 'KeyU', mod: false, shift: false, alt: false }));
      press('KeyS', 's');
      expect(props.handleToggleShuffle).toHaveBeenCalledTimes(1);
      press('KeyU', 'u');
      expect(props.handleToggleShuffle).toHaveBeenCalledTimes(2);
    });

    it('lets a rebound key work on a view switch', () => {
      localStorage.setItem('auralune_shortcuts', '{"goRadio":"Mod+Digit9"}');
      const { props } = renderHotkeys();
      press('Digit9', '9', { ctrlKey: true });
      expect(props.setActiveTab).toHaveBeenCalledWith('radio');
    });
  });

  describe('a focused slider', () => {
    it('hands a shortcut key back to the shortcuts', () => {
      const { props } = renderHotkeys();
      const slider = document.createElement('input');
      slider.type = 'range';
      document.body.appendChild(slider);
      slider.focus();

      const event = new KeyboardEvent('keydown', { code: 'KeyS', key: 's', cancelable: true });
      window.dispatchEvent(event);

      expect(props.handleToggleShuffle).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement).not.toBe(slider);
      slider.remove();
    });

    it('keeps a key that has no shortcut for the slider', () => {
      renderHotkeys();
      const slider = document.createElement('input');
      slider.type = 'range';
      document.body.appendChild(slider);
      slider.focus();

      const event = new KeyboardEvent('keydown', { code: 'Home', key: 'Home', cancelable: true });
      window.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(slider);
      slider.remove();
    });
  });
});

describe('useHotkeysManager while the first-run setup is open', () => {
  afterEach(cleanup);

  it('ignores every shortcut until it is enabled again', () => {
    const props = makeProps();
    const { rerender } = renderHook(({ enabled }) => useHotkeysManager({ ...props, enabled }), {
      initialProps: { enabled: false },
    });
    press('Space', ' ');
    press('Escape', 'Escape');
    expect(props.handlePlayPause).not.toHaveBeenCalled();
    expect(props.setIsBigScreen).not.toHaveBeenCalled();

    rerender({ enabled: true });
    press('Space', ' ');
    expect(props.handlePlayPause).toHaveBeenCalledTimes(1);
  });
});
