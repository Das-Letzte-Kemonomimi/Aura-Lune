import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cachedRecap, loadRecap } from '../state/recapCache';
import { emptyRecap } from '../test/recapFixture';
import { invokeMock } from '../test/ipcMock';
import { ANALYSIS_POLL_MS } from './useBackgroundAnalysis';
import { useTempoAnalysis } from './useTempoAnalysis';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('forgets old statistics as songs are analysed, and reports the end of a run once', async () => {
  let status = { enabled: true, running: true, analysed: 1, unclear: 0, total: 3 };
  invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_recap' ? emptyRecap() : status));
  const onFinished = vi.fn();
  renderHook(() => useTempoAnalysis(onFinished));
  const poll = (ms = ANALYSIS_POLL_MS) => act(() => vi.advanceTimersByTimeAsync(ms));
  await poll(0);
  const range = { kind: 'all_time' } as const;
  await loadRecap(range);

  status = { ...status, analysed: 2 };
  await poll();
  expect(cachedRecap(range)).toBeUndefined();
  expect(onFinished).not.toHaveBeenCalled();

  status = { ...status, running: false, analysed: 3 };
  await poll();
  await poll();
  expect(onFinished).toHaveBeenCalledTimes(1);
});
