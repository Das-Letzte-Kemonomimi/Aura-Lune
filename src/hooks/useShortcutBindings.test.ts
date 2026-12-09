import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SHORTCUTS_STORAGE_KEY,
  useShortcutBindings,
  useShortcutKeyLabels,
  useShortcutTitle,
} from './useShortcutBindings';
import { getTranslations, loadLocale } from '../i18n';
import { getShortcutAction, matchAction, type KeyEventLike } from '../utils/shortcutBindings';

const press = (code: string, key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  code,
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const plain = (code: string, extra: { mod?: boolean; shift?: boolean; alt?: boolean } = {}) => ({
  code,
  mod: false,
  shift: false,
  alt: false,
  ...extra,
});

describe('useShortcutBindings', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('starts with the defaults', () => {
    const { result } = renderHook(() => useShortcutBindings());
    expect(matchAction(press('KeyN', 'n'), result.current.bindings)).toBe('nextTrack');
    expect(result.current.isCustomized('nextTrack')).toBe(false);
  });

  it('saves a chosen key and uses it at once', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.setBinding('nextTrack', plain('KeyN', { alt: true })));

    expect(JSON.parse(localStorage.getItem(SHORTCUTS_STORAGE_KEY) ?? '{}')).toEqual({ nextTrack: 'Alt+KeyN' });
    expect(matchAction(press('KeyN', 'n', { altKey: true }), result.current.bindings)).toBe('nextTrack');
    expect(matchAction(press('KeyN', 'n'), result.current.bindings)).toBeNull();
    expect(result.current.isCustomized('nextTrack')).toBe(true);
  });

  it('shows a change made by one instance in another', () => {
    const first = renderHook(() => useShortcutBindings());
    const second = renderHook(() => useShortcutBindings());
    act(() => first.result.current.setBinding('shuffle', plain('KeyU')));
    expect(matchAction(press('KeyU', 'u'), second.result.current.bindings)).toBe('shuffle');
  });

  it('reads the saved keys on start', () => {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, '{"loop":"Mod+KeyY"}');
    const { result } = renderHook(() => useShortcutBindings());
    expect(matchAction(press('KeyY', 'y', { ctrlKey: true }), result.current.bindings)).toBe('loop');
  });

  it.each(['{broken', '[1,2]', '"x"'])('falls back to the defaults for unusable storage (%s)', (raw) => {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, raw);
    const { result } = renderHook(() => useShortcutBindings());
    expect(matchAction(press('KeyL', 'l'), result.current.bindings)).toBe('loop');
  });

  it('swaps the keys of two actions', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.swapBindings('shuffle', plain('KeyL'), 'loop'));

    expect(matchAction(press('KeyL', 'l'), result.current.bindings)).toBe('shuffle');
    expect(matchAction(press('KeyS', 's'), result.current.bindings)).toBe('loop');
  });

  it('swaps only the key that clashed and keeps the other action’s remaining keys', () => {
    const { result } = renderHook(() => useShortcutBindings());
    const collided = getShortcutAction('miniPlayer').defaults[0]; // F2
    act(() => result.current.swapBindings('shuffle', plain('F2'), 'miniPlayer', collided));

    expect(matchAction(press('F2', 'F2'), result.current.bindings)).toBe('shuffle');
    // The mini player gets shuffle's old key in place of F2, and keeps Shift+M.
    expect(matchAction(press('KeyS', 's'), result.current.bindings)).toBe('miniPlayer');
    expect(matchAction(press('KeyM', 'M', { shiftKey: true }), result.current.bindings)).toBe('miniPlayer');
  });

  it('keeps the characters of the other action’s remaining built-in keys', () => {
    const { result } = renderHook(() => useShortcutBindings());
    const collided = getShortcutAction('zoomIn').defaults[1]; // Ctrl + Numpad +
    act(() => result.current.swapBindings('shuffle', plain('NumpadAdd', { mod: true }), 'zoomIn', collided));

    expect(matchAction(press('NumpadAdd', '+', { ctrlKey: true }), result.current.bindings)).toBe('shuffle');
    // Ctrl + the + character still zooms in, whatever key makes it.
    expect(matchAction(press('Equal', '+', { ctrlKey: true, shiftKey: true }), result.current.bindings)).toBe('zoomIn');
    expect(matchAction(press('KeyS', 's'), result.current.bindings)).toBe('zoomIn');
  });

  it('resets one action or all of them', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => {
      result.current.setBinding('shuffle', plain('KeyU'));
      result.current.setBinding('loop', plain('KeyY'));
    });
    act(() => result.current.resetBinding('shuffle'));
    expect(matchAction(press('KeyS', 's'), result.current.bindings)).toBe('shuffle');
    expect(matchAction(press('KeyY', 'y'), result.current.bindings)).toBe('loop');

    act(() => result.current.resetAll());
    expect(matchAction(press('KeyL', 'l'), result.current.bindings)).toBe('loop');
    expect(result.current.isCustomized('loop')).toBe(false);
  });

  it('never changes a fixed action', () => {
    const { result } = renderHook(() => useShortcutBindings());
    act(() => result.current.setBinding('commandPalette', plain('KeyU')));
    expect(localStorage.getItem(SHORTCUTS_STORAGE_KEY)).toBeNull();
  });
});

describe('useShortcutKeyLabels', () => {
  beforeEach(() => localStorage.clear());

  it('returns the keys of an action as text, following a change', () => {
    const { result } = renderHook(() => ({ labels: useShortcutKeyLabels(getTranslations('en')), shortcuts: useShortcutBindings() }));
    expect(result.current.labels('miniPlayer')).toBe('F2 / Shift + M');
    act(() => result.current.shortcuts.setBinding('miniPlayer', plain('KeyU', { mod: true })));
    expect(result.current.labels('miniPlayer')).toBe('Ctrl + U');
  });
});

describe('useShortcutTitle', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('appends the keys of an action to a tooltip', () => {
    const { result } = renderHook(() => useShortcutTitle(getTranslations('en')));
    expect(result.current('nextTrack', 'Next track')).toBe('Next track (Ctrl + → / N)');
    expect(result.current('playPause', 'Play')).toBe('Play (Space)');
  });

  it('follows the keys the user chose', () => {
    localStorage.setItem(SHORTCUTS_STORAGE_KEY, '{"shuffle":"Alt+KeyU"}');
    const { result } = renderHook(() => useShortcutTitle(getTranslations('en')));
    expect(result.current('shuffle', 'Shuffle')).toBe('Shuffle (Alt + U)');
  });

  it('uses the key names of the language', async () => {
    await loadLocale('de');
    const { result } = renderHook(() => useShortcutTitle(getTranslations('de')));
    expect(result.current('playPause', 'Wiedergabe')).toBe('Wiedergabe (Leertaste)');
  });
});
