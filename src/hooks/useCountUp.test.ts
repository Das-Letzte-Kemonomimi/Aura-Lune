import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCountUp } from './useCountUp';

function mockMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce') }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useCountUp', () => {
  it('shows the target immediately when reduced motion is requested', () => {
    mockMotion(true);
    const { result, rerender } = renderHook(({ n }) => useCountUp(n), { initialProps: { n: 120 } });
    expect(result.current).toBe(120);
    rerender({ n: 40 });
    expect(result.current).toBe(40);
  });

  it('eases from zero to the target and from there to a new target', () => {
    mockMotion(false);
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ n }) => useCountUp(n, 100), { initialProps: { n: 100 } });
    expect(result.current).toBe(0);
    act(() => void vi.advanceTimersByTime(40));
    expect(result.current).toBeGreaterThan(0);
    expect(result.current).toBeLessThan(100);
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current).toBe(100);

    rerender({ n: 50 });
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current).toBe(50);
  });
});
