import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useInfinityQueue } from './useInfinityQueue';
import { getTranslations } from '../i18n';

describe('useInfinityQueue hook', () => {
  const loc = getTranslations('en');
  const showMessage = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('toggles infinityQueue state and notifies user', () => {
    const { result } = renderHook(() =>
      useInfinityQueue({ showMessage, loc })
    );

    act(() => {
      result.current.handleToggleInfinityQueue();
    });

    expect(result.current.infinityQueue).toBe(true);
    expect(localStorage.getItem('auralune_infinity_queue')).toBe('true');
    expect(showMessage).toHaveBeenCalled();
  });
});
