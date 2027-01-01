import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toastsStore } from '../state/volatileStores';
import { useToasts } from './useToasts';

describe('useToasts', () => {
  it('shows a message with a button even though info messages are off, since the button is the point', () => {
    const { result } = renderHook(() => useToasts());
    act(() => result.current.showMessage('Cleared', false, { label: 'Undo', onClick: () => {} }));
    expect(toastsStore.get().map((t) => t.text)).toEqual(['Cleared']);

    act(() => result.current.showMessage('Plain info'));
    expect(toastsStore.get().map((t) => t.text)).toEqual(['Cleared']);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    toastsStore.reset();
  });
  afterEach(() => vi.useRealTimers());

  it('shows errors and hides info messages by default', () => {
    const { result } = renderHook(() => useToasts());
    act(() => {
      result.current.showMessage('saved');
      result.current.showMessage('failed', true);
    });
    expect(toastsStore.get().map((t) => [t.level, t.text])).toEqual([['error', 'failed']]);
  });

  it('shows info messages when enabled', () => {
    const { result } = renderHook(() => useToasts({ showInfo: true }));
    act(() => result.current.showMessage('saved'));
    expect(toastsStore.get()[0]).toMatchObject({ level: 'info', text: 'saved' });
  });

  it('keeps earlier messages instead of overwriting them, up to the limit', () => {
    const { result } = renderHook(() => useToasts({ maxVisible: 2 }));
    act(() => {
      result.current.showMessage('a', true);
      result.current.showMessage('b', true);
      result.current.showMessage('c', true);
    });
    expect(toastsStore.get().map((t) => t.text)).toEqual(['b', 'c']);
  });

  it('does not duplicate an identical message', () => {
    const { result } = renderHook(() => useToasts());
    act(() => {
      result.current.showMessage('same', true);
      result.current.showMessage('same', true);
    });
    expect(toastsStore.get()).toHaveLength(1);
  });

  it('expires each message on its own timer', () => {
    const { result } = renderHook(() => useToasts({ durationMs: { error: 1000 } }));
    act(() => result.current.showMessage('first', true));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    act(() => result.current.showMessage('second', true));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(toastsStore.get().map((t) => t.text)).toEqual(['second']);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(toastsStore.get()).toHaveLength(0);
  });

  it('keeps the action of a message when the same text repeats without one', () => {
    const { result } = renderHook(() => useToasts());
    const onClick = vi.fn();
    act(() => result.current.showMessage('yt-dlp is missing', true, { label: 'Open', onClick }));
    act(() => result.current.showMessage('yt-dlp is missing', true));
    expect(toastsStore.get()).toHaveLength(1);
    expect(toastsStore.get()[0].action?.label).toBe('Open');
  });

  it('keeps a toast with an action on screen longer than a plain error', () => {
    const { result } = renderHook(() => useToasts());
    act(() => result.current.showMessage('fixable', true, { label: 'Fix', onClick: vi.fn() }));
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(toastsStore.get().map((t) => t.text)).toEqual(['fixable']);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(toastsStore.get()).toHaveLength(0);
  });

  it('lets an action set how long its toast stays', () => {
    const { result } = renderHook(() => useToasts());
    act(() => result.current.showMessage('Cleared', false, { label: 'Undo', onClick: vi.fn(), durationMs: 6000 }));
    act(() => {
      vi.advanceTimersByTime(5900);
    });
    expect(toastsStore.get()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(toastsStore.get()).toHaveLength(0);
  });

  it('keeps messages while they are held and gives them their full time afterwards', () => {
    const { result } = renderHook(() => useToasts({ durationMs: { error: 1000 } }));
    act(() => result.current.showMessage('first', true));
    act(() => result.current.hold(true));
    act(() => result.current.showMessage('second', true));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(toastsStore.get()).toHaveLength(2);

    act(() => result.current.hold(false));
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(toastsStore.get()).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(toastsStore.get()).toHaveLength(0);
  });

  it('keeps a stable showMessage reference across renders', () => {
    const { result, rerender } = renderHook(() => useToasts());
    const first = result.current.showMessage;
    rerender();
    expect(result.current.showMessage).toBe(first);
  });

  it('clears pending timers on unmount', () => {
    const { result, unmount } = renderHook(() => useToasts());
    act(() => result.current.showMessage('x', true));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
