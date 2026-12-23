import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { audioReport } from '../test/audioReport';
import { invokeMock } from '../test/ipcMock';
import type { AudioFileReport } from '../types/audioReport';
import { useAudioFileReport } from './useAudioFileReport';

/** Answers by path, given by hand. */
function answersByPath() {
  const pending = new Map<string, (report: AudioFileReport | null) => void>();
  invokeMock.mockImplementation((_cmd, args) => new Promise((resolve) => pending.set(args.path, resolve)));
  return (path: string, report: AudioFileReport | null) => act(async () => pending.get(path)?.(report));
}

describe('useAudioFileReport', () => {
  it('drops the answer for a track that is no longer shown', async () => {
    const answer = answersByPath();
    const { result, rerender } = renderHook(({ path }) => useAudioFileReport(path), { initialProps: { path: 'a.flac' } });
    rerender({ path: 'b.flac' });
    await answer('a.flac', audioReport());
    expect(result.current).toMatchObject({ report: null, loading: true });

    const second = audioReport();
    await answer('b.flac', second);
    expect(result.current).toMatchObject({ report: second, loading: false });
  });

  it('shows no old values while the next track is measured', async () => {
    const answer = answersByPath();
    const { result, rerender } = renderHook(({ path }) => useAudioFileReport(path), { initialProps: { path: 'a.flac' } });
    await answer('a.flac', audioReport());
    rerender({ path: 'b.flac' });
    expect(result.current).toMatchObject({ report: null, loading: true });
  });

  it('measures again past the cache after an error', async () => {
    invokeMock.mockRejectedValueOnce({ code: 'engine', message: 'broken file' });
    const { result } = renderHook(() => useAudioFileReport('a.flac'));
    await waitFor(() => expect(result.current.error).toContain('broken file'));

    const report = audioReport();
    invokeMock.mockResolvedValueOnce(report);
    act(() => result.current.measureAgain());
    expect(result.current).toMatchObject({ error: null, loading: true });
    await waitFor(() => expect(result.current.report).toBe(report));
    expect(invokeMock).toHaveBeenLastCalledWith('analyze_audio_file', { path: 'a.flac', forceRecompute: true });
  });

  it('asks for nothing without a path', () => {
    const { result } = renderHook(() => useAudioFileReport(null));
    expect(result.current.loading).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
