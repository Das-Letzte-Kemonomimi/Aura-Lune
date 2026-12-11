import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { SOUND_ANALYSIS_POLL_MS, useSoundAnalysis } from './useSoundAnalysis';

describe('useSoundAnalysis', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const nextPoll = () => act(() => vi.advanceTimersByTimeAsync(SOUND_ANALYSIS_POLL_MS));

  it('drops a read error once the progress can be read again', async () => {
    invokeMock.mockRejectedValueOnce(new Error('database is busy'));
    invokeMock.mockResolvedValue({ enabled: true });
    const { result } = renderHook(() => useSoundAnalysis());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.error).toContain('database is busy');

    await nextPoll();

    expect(result.current.error).toBeNull();
  });

  it('keeps showing why pausing failed', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'set_sound_analysis_enabled'
        ? Promise.reject(new Error('read-only'))
        : Promise.resolve({ enabled: true }),
    );
    const { result } = renderHook(() => useSoundAnalysis());

    await act(() => result.current.setEnabled(false));
    await nextPoll();

    expect(result.current.error).toContain('read-only');
  });
});
