import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHORTCUTS_STORAGE_KEY, useShortcutBindings, useShortcutKeyLabels } from './useShortcutBindings';
import { matchAction, type KeyEventLike } from '../utils/shortcutBindings';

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
    const { result } = renderHook(() => ({ labels: useShortcutKeyLabels(), shortcuts: useShortcutBindings() }));
    expect(result.current.labels('miniPlayer')).toBe('F2 / Shift + M');
    act(() => result.current.shortcuts.setBinding('miniPlayer', plain('KeyU', { mod: true })));
    expect(result.current.labels('miniPlayer')).toBe('Ctrl + U');
  });
});
