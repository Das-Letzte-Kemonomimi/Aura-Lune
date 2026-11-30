import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, renderHook } from '@testing-library/react';
import { useStoryNavigation } from './useStoryNavigation';

type Options = Parameters<typeof useStoryNavigation>[0];
const base: Options = { count: 4, resetKey: 'a', autoAdvance: false, paused: false, intervalMs: 1000 };

function mockMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce') }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useStoryNavigation', () => {
  it('moves with next, prev and the arrow keys and stays inside the slides', () => {
    mockMotion(false);
    const { result } = renderHook(() => useStoryNavigation(base));
    expect(result.current.index).toBe(0);
    act(() => result.current.prev());
    expect(result.current.index).toBe(0);

    fireEvent.keyDown(document, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(result.current.index).toBe(2);
    fireEvent.keyDown(document, { key: 'ArrowLeft' });
    expect(result.current.index).toBe(1);

    act(() => result.current.goTo(99));
    expect(result.current.index).toBe(3);
    act(() => result.current.next());
    expect(result.current.index).toBe(3);
  });

  it('leaves the arrow keys to the controls that use them', () => {
    mockMotion(false);
    const { result } = renderHook(() => useStoryNavigation(base));
    const select = document.body.appendChild(document.createElement('select'));
    const tabs = document.body.appendChild(document.createElement('div'));
    tabs.setAttribute('role', 'tablist');
    const tab = tabs.appendChild(document.createElement('button'));
    fireEvent.keyDown(select, { key: 'ArrowRight' });
    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    fireEvent.keyDown(document, { key: 'ArrowRight', ctrlKey: true });
    expect(result.current.index).toBe(0);
    select.remove();
    tabs.remove();
  });

  it('returns to the first slide when the reset key changes and clamps when slides disappear', () => {
    mockMotion(false);
    const { result, rerender } = renderHook((props: Options) => useStoryNavigation(props), { initialProps: base });
    act(() => result.current.goTo(3));
    rerender({ ...base, count: 2 });
    expect(result.current.index).toBe(1);
    rerender({ ...base, count: 2, resetKey: 'b' });
    expect(result.current.index).toBe(0);
  });

  it('advances on a timer, waits while paused and stops on the last slide', () => {
    mockMotion(false);
    vi.useFakeTimers();
    const { result, rerender } = renderHook((props: Options) => useStoryNavigation(props), {
      initialProps: { ...base, autoAdvance: true },
    });
    act(() => void vi.advanceTimersByTime(1000));
    expect(result.current.index).toBe(1);

    rerender({ ...base, autoAdvance: true, paused: true });
    act(() => void vi.advanceTimersByTime(5000));
    expect(result.current.index).toBe(1);

    rerender({ ...base, autoAdvance: true, paused: false });
    // Each step re-arms the timer after React has rendered, so tick one slide at a time.
    for (let i = 0; i < 5; i++) act(() => void vi.advanceTimersByTime(1000));
    expect(result.current.index).toBe(3);
  });

  it('never advances on its own under reduced motion', () => {
    mockMotion(true);
    vi.useFakeTimers();
    const { result } = renderHook(() => useStoryNavigation({ ...base, autoAdvance: true }));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current.index).toBe(0);
    expect(result.current.autoAdvanceAvailable).toBe(false);
  });
});
