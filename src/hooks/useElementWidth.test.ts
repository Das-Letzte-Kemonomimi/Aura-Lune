import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useElementWidth } from './useElementWidth';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  disconnected = false;
  callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }
  observe() {}
  disconnect() {
    this.disconnected = true;
  }
  fire() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

function elementWithWidth(width: number) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width });
  return el;
}

describe('useElementWidth', () => {
  beforeEach(() => {
    FakeResizeObserver.instances = [];
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('measures on mount and after a resize, one update per frame', () => {
    let width = 640;
    const el = elementWithWidth(0);
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => width });
    const ref = { current: el };
    const { result } = renderHook(() => useElementWidth(ref));
    expect(result.current).toBe(640);

    width = 900;
    act(() => {
      FakeResizeObserver.instances[0].fire();
      FakeResizeObserver.instances[0].fire();
    });
    expect(result.current).toBe(640);
    act(() => {
      vi.runAllTimers();
    });
    expect(result.current).toBe(900);
  });

  it('disconnects on unmount', () => {
    const ref = { current: elementWithWidth(100) };
    const { unmount } = renderHook(() => useElementWidth(ref));
    unmount();
    expect(FakeResizeObserver.instances[0].disconnected).toBe(true);
  });

  it('stays 0 without an element', () => {
    const { result } = renderHook(() => useElementWidth({ current: null }));
    expect(result.current).toBe(0);
  });
});
