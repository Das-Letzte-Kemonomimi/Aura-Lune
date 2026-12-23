import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  livePlayback,
  useLivePositionMs,
  useLiveSelector,
  useLiveVolume,
  currentPositionMs,
  currentVolume,
} from './livePlayback';

beforeEach(() => {
  livePlayback.reset();
});

describe('livePlayback store', () => {
  it('returns fallbacks until the first status arrives', () => {
    const { result } = renderHook(() => ({
      pos: useLivePositionMs(1234),
      vol: useLiveVolume(0.42),
    }));
    expect(result.current).toEqual({ pos: 1234, vol: 0.42 });
    expect(currentPositionMs(99)).toBe(99);
    expect(currentVolume(0.42)).toBe(0.42);
  });

  it('tracks live volume independently from position', () => {
    let posRenders = 0;
    const { result } = renderHook(() => {
      posRenders++;
      return {
        pos: useLivePositionMs(100),
        vol: useLiveVolume(0.5),
      };
    });
    expect(result.current).toEqual({ pos: 100, vol: 0.5 });

    act(() => livePlayback.publish({ volume: 0.75 }));
    expect(result.current).toEqual({ pos: 100, vol: 0.75 });
    expect(currentVolume(0.5)).toBe(0.75);
    expect(currentPositionMs(100)).toBe(100);
    expect(posRenders).toBe(2);

    const beforeRepeat = posRenders;
    act(() => livePlayback.publish({ volume: 0.75 }));
    expect(posRenders).toBe(beforeRepeat);
  });

  it('pushes new frames to subscribers', () => {
    const { result } = renderHook(() => useLivePositionMs(0));
    act(() => livePlayback.publish({ positionMs: 42_000 }));
    expect(result.current).toBe(42_000);
    expect(currentPositionMs(0)).toBe(42_000);
  });

  it('does not notify subscribers when a frame repeats the same values', () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useLivePositionMs(0);
    });
    act(() => livePlayback.publish({ positionMs: 500 }));
    const after = renders;
    act(() => livePlayback.publish({ positionMs: 500 }));
    expect(renders).toBe(after);
  });

  it('useLiveSelector re-renders only when the derived value changes', () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useLiveSelector((s) => Math.floor(s.positionMs / 1000));
    });
    act(() => livePlayback.publish({ positionMs: 1_100 }));
    expect(result.current).toBe(1);
    const afterFirst = renders;

    act(() => livePlayback.publish({ positionMs: 1_400 })); // the same second
    expect(renders).toBe(afterFirst);

    act(() => livePlayback.publish({ positionMs: 2_050 }));
    expect(result.current).toBe(2);
    expect(renders).toBe(afterFirst + 1);
  });

  it('position consumers ignore the volume', () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useLivePositionMs(0);
    });
    act(() => livePlayback.publish({ positionMs: 100 }));
    act(() => livePlayback.publish({ volume: 0.3 }));
    expect(renders).toBe(2);
  });
});
