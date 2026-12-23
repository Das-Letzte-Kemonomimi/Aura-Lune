// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { soundscapeEngine } from '../utils/soundscapeAudio';
import { useAmbienceMode } from './useAmbienceMode';

describe('useAmbienceMode', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves the chosen effect and restores it on the next mount', () => {
    const first = renderHook(() => useAmbienceMode());
    act(() => first.result.current.selectAmbienceMode('snow'));
    first.unmount();

    const second = renderHook(() => useAmbienceMode());
    expect(second.result.current.ambienceMode).toBe('snow');
  });

  it('lets the background sounds follow the chosen effect', () => {
    const sync = vi.spyOn(soundscapeEngine, 'syncWithVisualAmbience').mockImplementation(() => {});
    const { result } = renderHook(() => useAmbienceMode());
    act(() => result.current.selectAmbienceMode('embers'));
    expect(sync).toHaveBeenCalledWith('embers');
  });

  it('still switches the effect when Web Audio is not available', () => {
    vi.spyOn(soundscapeEngine, 'syncWithVisualAmbience').mockImplementation(() => {
      throw new Error('no AudioContext');
    });
    const { result } = renderHook(() => useAmbienceMode());
    act(() => result.current.selectAmbienceMode('momiji'));
    expect(result.current.ambienceMode).toBe('momiji');
  });

  it('ignores an unknown saved mode', () => {
    localStorage.setItem('auralune_ambience_mode', 'confetti');
    const { result } = renderHook(() => useAmbienceMode());
    expect(result.current.ambienceMode).toBe('off');
  });
});
