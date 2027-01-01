import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAVE_MS, usePresence, usePresenceList } from './usePresence';

const names = (list: { item: string; leaving: boolean }[]) => list.map(({ item, leaving }) => (leaving ? `(${item})` : item));

describe('usePresenceList', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('keeps a removed item in its place until its exit is over', () => {
    const { result, rerender } = renderHook(({ items }) => usePresenceList(items, String), { initialProps: { items: ['a', 'b', 'c'] } });
    rerender({ items: ['a', 'c'] });
    expect(names(result.current)).toEqual(['a', '(b)', 'c']);
    act(() => void vi.advanceTimersByTime(LEAVE_MS));
    expect(names(result.current)).toEqual(['a', 'c']);
  });

  it('lets an item leave with the content it had last', () => {
    const job = { id: 1, state: 'running' };
    const { result, rerender } = renderHook(({ items }) => usePresenceList(items, ({ id }) => id), { initialProps: { items: [job] } });
    rerender({ items: [{ ...job, state: 'done' }] });
    rerender({ items: [] });
    expect(result.current).toEqual([{ key: 1, item: { id: 1, state: 'done' }, leaving: true }]);
  });

  it('keeps the order when the first and several neighbours go', () => {
    const { result, rerender } = renderHook(({ items }) => usePresenceList(items, String), { initialProps: { items: ['a', 'b', 'c', 'd'] } });
    rerender({ items: ['d'] });
    expect(names(result.current)).toEqual(['(a)', '(b)', '(c)', 'd']);
  });

  it('takes an item back that returns while it is leaving', () => {
    const { result, rerender } = renderHook(({ items }) => usePresenceList(items, String), { initialProps: { items: ['a', 'b'] } });
    rerender({ items: ['a'] });
    rerender({ items: ['a', 'b'] });
    act(() => void vi.advanceTimersByTime(LEAVE_MS * 2));
    expect(names(result.current)).toEqual(['a', 'b']);
  });
});

describe('usePresence', () => {
  afterEach(() => void vi.useRealTimers());

  it('goes from open through leaving to gone', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ open }) => usePresence(open), { initialProps: { open: true } });
    expect(result.current).toBe('open');
    rerender({ open: false });
    expect(result.current).toBe('leaving');
    act(() => void vi.advanceTimersByTime(LEAVE_MS));
    expect(result.current).toBeNull();
  });
});
