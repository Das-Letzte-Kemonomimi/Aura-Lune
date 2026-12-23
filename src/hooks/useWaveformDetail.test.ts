import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { useWaveformDetail } from './useWaveformDetail';

const STYLE_KEY = 'auralune_waveform_style';

/** One frame with this level. */
function bytes(level: number): ArrayBuffer {
  const buffer = new ArrayBuffer(12);
  const view = new DataView(buffer);
  view.setFloat32(0, 43, true);
  view.setUint32(4, 1, true);
  view.setUint8(8, level);
  return buffer;
}

const beat = (time_ms: number) => ({ time_ms, beat_number: 1, is_downbeat: true });

describe('useWaveformDetail', () => {
  beforeEach(() => localStorage.clear());

  it.each([
    ['another style is selected', 'mirror', '16'],
    ['the DJ wave shows the full track', 'scrolling', 'full'],
  ])('asks for nothing while %s', (_, style, zoom) => {
    localStorage.setItem(STYLE_KEY, style);
    localStorage.setItem('auralune_waveform_zoom', zoom);
    const { result } = renderHook(() => useWaveformDetail({ path: '/a.flac', trackId: 1 }));
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
  });

  it('loads the wave and the beats for the DJ wave', async () => {
    localStorage.setItem(STYLE_KEY, 'scrolling');
    invokeMock.mockImplementation(async (cmd) => (cmd === 'get_cached_chords' ? { beat_grid: [beat(500)] } : bytes(77)));
    const { result } = renderHook(() => useWaveformDetail({ path: '/a.flac', trackId: 1 }));
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.detail?.frames[0]).toBe(77));
    expect(result.current).toMatchObject({ isLoading: false, beats: [beat(500)] });
    expect(invokeMock).toHaveBeenCalledWith('get_track_waveform_detail', { path: '/a.flac', trackId: 1 });
  });

  it('stops loading when the wave cannot be read, and still shows the beats', async () => {
    localStorage.setItem(STYLE_KEY, 'scrolling');
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'get_cached_chords') return { beat_grid: [beat(500)] };
      throw new Error('no audio');
    });
    const { result } = renderHook(() => useWaveformDetail({ path: '/a.flac', trackId: 1 }));
    await waitFor(() => expect(result.current).toEqual({ detail: null, isLoading: false, beats: [beat(500)] }));
  });

  it('never shows the wave of the previous track', async () => {
    localStorage.setItem(STYLE_KEY, 'scrolling');
    const answers = new Map<string, (buffer: ArrayBuffer) => void>();
    invokeMock.mockImplementation((cmd, args) =>
      cmd === 'get_track_waveform_detail'
        ? new Promise((resolve) => answers.set((args as { path: string }).path, resolve))
        : Promise.resolve(null),
    );
    const { result, rerender } = renderHook(({ path }) => useWaveformDetail({ path, trackId: null }), {
      initialProps: { path: '/a.flac' },
    });
    await act(async () => answers.get('/a.flac')!(bytes(1)));
    expect(result.current.detail?.frames[0]).toBe(1);

    rerender({ path: '/b.flac' });
    expect(result.current).toMatchObject({ detail: null, isLoading: true });
    rerender({ path: '/c.flac' });
    await act(async () => answers.get('/b.flac')!(bytes(2)));
    expect(result.current).toMatchObject({ detail: null, isLoading: true });
    await act(async () => answers.get('/c.flac')!(bytes(3)));
    expect(result.current.detail?.frames[0]).toBe(3);
  });
});
