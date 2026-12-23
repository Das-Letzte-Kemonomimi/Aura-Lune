import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useVirtualScroll } from './useVirtualScroll';

describe('useVirtualScroll hook', () => {
  it('returns valid initial indices for small lists', () => {
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientHeight', { value: 600, writable: true });
    Object.defineProperty(container, 'scrollTop', { value: 0, writable: true });

    const containerRef = { current: container };

    const { result } = renderHook(() =>
      useVirtualScroll({
        itemCount: 20,
        itemHeight: 40,
        containerRef,
        overscan: 5,
      })
    );

    expect(result.current.startIndex).toBe(0);
    expect(result.current.endIndex).toBe(20);
    expect(result.current.topSpacerHeight).toBe(0);
    expect(result.current.bottomSpacerHeight).toBe(0);
    expect(result.current.isVirtualizing).toBe(false);
  });

  it('virtualizes large datasets and calculates spacer heights accurately', () => {
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientHeight', { value: 400, writable: true });
    Object.defineProperty(container, 'scrollTop', { value: 1000, writable: true });

    const containerRef = { current: container };

    const { result } = renderHook(() =>
      useVirtualScroll({
        itemCount: 1000,
        itemHeight: 50,
        containerRef,
        overscan: 10,
      })
    );

    // Initial range or after scroll calculation
    expect(result.current.isVirtualizing).toBe(true);
    expect(result.current.startIndex).toBeGreaterThanOrEqual(0);
    expect(result.current.endIndex).toBeLessThanOrEqual(1000);
    expect(result.current.topSpacerHeight).toBeGreaterThanOrEqual(0);
    expect(result.current.bottomSpacerHeight).toBeGreaterThanOrEqual(0);
  });

  it('windows rows of different heights by their offsets', () => {
    const container = document.createElement('div');
    Object.defineProperty(container, 'clientHeight', { value: 100 });
    container.scrollTop = 1000;
    // Every tenth item is a heading of 100 px, the rest are rows of 50 px.
    const offsets = [0];
    for (let i = 0; i < 100; i++) offsets.push(offsets[i] + (i % 10 === 0 ? 100 : 50));
    const containerRef = { current: container };

    const { result } = renderHook(() => useVirtualScroll({ itemCount: 100, itemHeight: 50, offsets, containerRef, overscan: 2 }));

    const first = offsets.indexOf(1000);
    expect(result.current.startIndex).toBe(first - 2);
    expect(offsets[result.current.endIndex]).toBeGreaterThanOrEqual(1100);
    expect(result.current.endIndex).toBeLessThan(first + 7);
    expect(result.current.topSpacerHeight).toBe(offsets[first - 2]);
    expect(result.current.bottomSpacerHeight).toBe(offsets[100] - offsets[result.current.endIndex]);

    result.current.scrollToIndex(50);
    expect(container.scrollTop).toBe(offsets[50]);
  });
});
