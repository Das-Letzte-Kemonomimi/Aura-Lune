import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, renderHook } from '@testing-library/react';
import type React from 'react';
import { HOLD_THRESHOLD_MS, useStoryNavigation } from './useStoryNavigation';

type Options = Parameters<typeof useStoryNavigation>[0];
const base: Options = { count: 4, resetKey: 'a' };

function mockMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce') }));
}

/** A fake pointer event on a 300 px wide surface. */
function pointer(clientX: number, button = 0) {
  const currentTarget = { getBoundingClientRect: () => ({ left: 0, width: 300 }) };
  return { button, clientX, currentTarget } as unknown as React.PointerEvent<HTMLElement>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  it('turns the page on a tap: the left third goes back, the rest forward', () => {
    mockMotion(false);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const { result } = renderHook(() => useStoryNavigation(base));
    const tap = (x: number) => {
      act(() => result.current.surfaceHandlers.onPointerDown(pointer(x)));
      expect(result.current.paused).toBe(true);
      act(() => result.current.surfaceHandlers.onPointerUp(pointer(x)));
    };
    tap(250);
    expect(result.current.index).toBe(1);
    tap(150);
    expect(result.current.index).toBe(2);
    tap(20);
    expect(result.current.index).toBe(1);
    expect(result.current.paused).toBe(false);
    now.mockRestore();
  });

  it('only pauses on a long press and ignores other buttons', () => {
    mockMotion(false);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const { result } = renderHook(() => useStoryNavigation(base));
    act(() => result.current.surfaceHandlers.onPointerDown(pointer(250)));
    expect(result.current.held).toBe(true);
    now.mockReturnValue(1_000 + HOLD_THRESHOLD_MS + 50);
    act(() => result.current.surfaceHandlers.onPointerUp(pointer(250)));
    expect(result.current.index).toBe(0);
    expect(result.current.held).toBe(false);

    act(() => result.current.surfaceHandlers.onPointerDown(pointer(250, 2)));
    expect(result.current.held).toBe(false);
    now.mockRestore();
  });

  it('pauses and resumes with Space, but leaves Space to a focused button', () => {
    mockMotion(false);
    const { result } = renderHook(() => useStoryNavigation(base));
    fireEvent.keyDown(document, { key: ' ' });
    expect(result.current.userPaused).toBe(true);
    expect(result.current.paused).toBe(true);
    const button = document.body.appendChild(document.createElement('button'));
    fireEvent.keyDown(button, { key: ' ' });
    expect(result.current.userPaused).toBe(true);
    button.remove();
    act(() => result.current.togglePause());
    expect(result.current.paused).toBe(false);
  });

  it('runs on its own only when motion is allowed', () => {
    mockMotion(false);
    expect(renderHook(() => useStoryNavigation(base)).result.current.timed).toBe(true);
    mockMotion(true);
    expect(renderHook(() => useStoryNavigation(base)).result.current.timed).toBe(false);
  });
});
