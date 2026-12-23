import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTrimToFit } from './useTrimToFit';

let fireResize: () => void = () => {};

class FakeResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    fireResize = () => callback([], this as unknown as ResizeObserver);
  }
  observe() {}
  disconnect() {}
}

const STEPS = ['', 'counts', 'counts labels'] as const;

/** A bar whose content needs 300, 200 or 100 px, depending on what has been trimmed. */
function makeBar(availableWidth: () => number) {
  const bar = document.createElement('div');
  const content = document.createElement('div');
  bar.append(content);
  const needed: Record<string, number> = { '': 300, counts: 200, 'counts labels': 100 };
  Object.defineProperty(content, 'clientWidth', { get: availableWidth });
  Object.defineProperty(content, 'scrollWidth', {
    get: () => Math.max(availableWidth(), needed[bar.dataset.trim ?? '']),
  });
  return { bar, content };
}

describe('useTrimToFit', () => {
  beforeEach(() => {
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

  const resizeTo = (setWidth: () => void) => {
    setWidth();
    act(() => {
      fireResize();
      vi.runAllTimers();
    });
  };

  it('trims only as much as needed, and brings detail back when there is room', () => {
    let width = 250;
    const { bar, content } = makeBar(() => width);
    renderHook(() => useTrimToFit({ current: bar }, { current: content }, STEPS));
    expect(bar.dataset.trim).toBe('counts');

    resizeTo(() => { width = 120; });
    expect(bar.dataset.trim).toBe('counts labels');

    resizeTo(() => { width = 400; });
    expect(bar.dataset.trim).toBe('');
  });

  it('settles on the last step when nothing fits', () => {
    const { bar, content } = makeBar(() => 50);
    renderHook(() => useTrimToFit({ current: bar }, { current: content }, STEPS));
    expect(bar.dataset.trim).toBe('counts labels');
  });

  it('tolerates a 1px subpixel rounding delta without dropping a step', () => {
    const { bar, content } = makeBar(() => 299);
    renderHook(() => useTrimToFit({ current: bar }, { current: content }, STEPS));
    expect(bar.dataset.trim).toBe('');
  });
});
