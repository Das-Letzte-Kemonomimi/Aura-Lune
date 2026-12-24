import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { setHostActivity } from '../state/windowActivity';
import { useVisibleInterval } from './useVisibleInterval';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const pass = (ms: number) => void act(() => vi.advanceTimersByTime(ms));

it('rests in a hidden window and catches up when it is back', () => {
  const callback = vi.fn();
  renderHook(() => useVisibleInterval(callback, 1000));
  pass(2000);
  expect(callback).toHaveBeenCalledTimes(2);

  act(() => setHostActivity('hidden'));
  pass(5000);
  expect(callback).toHaveBeenCalledTimes(2);

  act(() => setHostActivity('background'));
  expect(callback).toHaveBeenCalledTimes(3);
  // Already running, so getting the focus is no reason to read again.
  act(() => setHostActivity('active'));
  pass(1000);
  expect(callback).toHaveBeenCalledTimes(4);
});

it('stays quiet while disabled, also when the window comes back', () => {
  const callback = vi.fn();
  const { rerender, unmount } = renderHook(({ enabled }) => useVisibleInterval(callback, 1000, enabled), {
    initialProps: { enabled: false },
  });
  act(() => setHostActivity('hidden'));
  act(() => setHostActivity('active'));
  pass(3000);
  expect(callback).not.toHaveBeenCalled();
  rerender({ enabled: true });
  pass(1000);
  expect(callback).toHaveBeenCalledTimes(1);
  unmount();
  pass(3000);
  expect(callback).toHaveBeenCalledTimes(1);
});
