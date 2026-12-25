import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY,
  TRANSCODE_LAST_DIR_STORAGE_KEY,
  useTranscodeManager,
  type UseTranscodeManagerProps,
} from './useTranscodeManager';
import { getTranslations } from '../i18n';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../types/player';
import { invokeMock } from '../test/ipcMock';

function makeTrack(path: string): TrackRecord {
  return {
    id: 42,
    path,
    title: 'Rendered',
    artist: 'Artist',
    album_artist: null,
    album_id: null,
    disc_no: 1,
    track_no: 1,
    duration_ms: 120000,
    format: 'opus',
    sample_rate: 48000,
    channels: 2,
    bit_depth: 16,
    file_size: 1024,
    modified_time: 1000,
    is_favorite: false,
    play_count: 0,
    last_played_at: null,
    total_play_time_ms: 0,
  };
}

describe('useTranscodeManager', () => {
  const loc = getTranslations('en');

  const createProps = () => ({
    filePath: '/path/to/audio.flac',
    setFilePath: vi.fn(),
    currentPlayingTrack: null,
    status: DEFAULT_PLAYBACK_STATUS,
    loopPointA: null,
    loopPointB: null,
    currentTrackBookmarks: [],
    activeTrackId: null,
    reverbEnabled: false,
    reverbLevel: 0,
    language: 'en' as const,
    loc,
    t: loc,
    showMessage: vi.fn(),
    setIsExportOpen: vi.fn(),
    refreshTrackBookmarks: vi.fn(),
    handleAddTrackToQueue: vi.fn().mockResolvedValue(undefined),
    loadLibrary: vi.fn().mockResolvedValue(undefined),
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('persists transcodeAutoEnqueue state across remounts and falls back on invalid data', () => {
    const first = renderHook(() => useTranscodeManager(createProps()));
    expect(first.result.current.transcodeAutoEnqueue).toBe(true);

    act(() => {
      first.result.current.setTranscodeAutoEnqueue(false);
    });
    expect(first.result.current.transcodeAutoEnqueue).toBe(false);
    expect(localStorage.getItem(TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY)).toBe('false');
    first.unmount();

    const second = renderHook(() => useTranscodeManager(createProps()));
    expect(second.result.current.transcodeAutoEnqueue).toBe(false);

    act(() => {
      second.result.current.setTranscodeAutoEnqueue(true);
    });
    expect(localStorage.getItem(TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY)).toBe('true');
    second.unmount();

    localStorage.setItem(TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY, 'not-a-boolean');
    const third = renderHook(() => useTranscodeManager(createProps()));
    expect(third.result.current.transcodeAutoEnqueue).toBe(true);
  });

  it('skips auto-enqueue after export when the persisted preference is false', async () => {
    localStorage.setItem(TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY, 'false');
    const props = createProps();
    const rendered = makeTrack('/music/rendered.opus');

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'transcode_file') return rendered.path;
      if (cmd === 'get_library_track') return rendered;
      return undefined;
    });

    const { result } = renderHook(() => useTranscodeManager(props));
    expect(result.current.transcodeAutoEnqueue).toBe(false);
    act(() => result.current.setTranscodeOutput('/music/rendered.opus'));

    await act(async () => {
      await result.current.handleTranscode();
    });

    expect(props.handleAddTrackToQueue).not.toHaveBeenCalled();
    expect(result.current.lastExportedTrack).toEqual(rendered);
  });

  it('auto-enqueues rendered track when enabled and respects disabling mid-export', async () => {
    const props = createProps();
    const rendered = makeTrack('/music/rendered.opus');

    let resolveTranscode!: (savedPath: string) => void;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'transcode_file') {
        return new Promise<string>((resolve) => {
          resolveTranscode = resolve;
        });
      }
      if (cmd === 'get_library_track') return Promise.resolve(rendered);
      return Promise.resolve(undefined);
    });

    const { result } = renderHook(() => useTranscodeManager(props));
    act(() => result.current.setTranscodeOutput('/music/rendered.opus'));

    let transcodePromise!: Promise<void>;
    act(() => {
      transcodePromise = result.current.handleTranscode();
    });

    act(() => {
      result.current.setTranscodeAutoEnqueue(false);
    });

    await act(async () => {
      resolveTranscode(rendered.path);
      await transcodePromise;
    });

    expect(props.handleAddTrackToQueue).not.toHaveBeenCalled();

    act(() => {
      result.current.setTranscodeAutoEnqueue(true);
    });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'transcode_file') return rendered.path;
      if (cmd === 'get_library_track') return rendered;
      return undefined;
    });

    await act(async () => {
      await result.current.handleTranscode();
    });

    expect(props.handleAddTrackToQueue).toHaveBeenCalledWith(rendered);
  });

  it('uses the name that was really saved when the chosen one was taken', async () => {
    const props = createProps();
    const saved = '/music/song (2).opus';
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'transcode_file' ? saved : null));

    const { result } = renderHook(() => useTranscodeManager(props));
    act(() => result.current.setTranscodeOutput('/music/song.opus'));
    await act(async () => {
      await result.current.handleTranscode();
    });

    expect(invokeMock).toHaveBeenCalledWith('scan_paths', { paths: [saved] });
    expect(invokeMock).toHaveBeenCalledWith('get_library_track', { trackId: null, path: saved });
    expect(result.current.lastExportedTrack?.path).toBe(saved);
    expect(props.handleAddTrackToQueue).toHaveBeenCalledWith(expect.objectContaining({ path: saved }));
    expect(props.showMessage).toHaveBeenLastCalledWith(expect.stringContaining(saved));
  });

  it('updates output filename correctly when format changes', () => {
    const { result } = renderHook(() => useTranscodeManager(createProps()));

    act(() => {
      result.current.updateTranscodeOutputFilename('/music/song.wav', 'Flac');
    });

    expect(result.current.transcodeOutput).toBe('/music/song.flac');
  });

  it('formats loop range in filename when applyRange is enabled', () => {
    const { result } = renderHook(() => useTranscodeManager(createProps()));

    act(() => {
      result.current.updateTranscodeOutputFilename(
        '/music/track.mp3',
        'Opus',
        '0:10.000',
        '0:25.000',
        true
      );
    });

    expect(result.current.transcodeOutput).toBe('/music/track_loop_10000-25000.opus');
  });

  it('opens the export dialog with the A-B range from the loop editor', () => {
    const props = createProps();
    const { result } = renderHook(() => useTranscodeManager(props));

    act(() => {
      result.current.handleExportLoopFromModal(10_000, 25_000);
    });

    expect(props.setIsExportOpen).toHaveBeenCalledWith(true);
    expect(result.current.transcodeApplyRange).toBe(true);
    expect(result.current.transcodeRangeA).toBe('0:10.000');
    expect(result.current.transcodeRangeB).toBe('0:25.000');
    expect(result.current.transcodeOutput).toBe('/path/to/audio_loop_10000-25000.opus');
  });

  describe('export dialog defaults', () => {
    const playing = { ...makeTrack('/music/Album/song.flac') };

    it('defaults the output to the folder of the playing track when the dialog opens', () => {
      const props: UseTranscodeManagerProps = { ...createProps(), filePath: '', currentPlayingTrack: playing, isExportOpen: false };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });

      rerender({ ...props, isExportOpen: true });

      expect(result.current.transcodeOutput).toBe('/music/Album/song.opus');
    });

    it('does not overwrite what the user typed when the track, loop or format changes while it is open', () => {
      const props: UseTranscodeManagerProps = { ...createProps(), filePath: '', currentPlayingTrack: playing, isExportOpen: false };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });
      rerender({ ...props, isExportOpen: true });

      act(() => result.current.setTranscodeOutput('/exports/my-own-name.opus'));
      act(() => result.current.setTranscodeRangeA('0:05.000'));
      rerender({ ...props, isExportOpen: true, loopPointA: 5000, loopPointB: 9000 });
      rerender({ ...props, isExportOpen: true, loopPointA: 5000, loopPointB: 9000, filePath: '/other/file.wav' });
      act(() => result.current.setTranscodeFormat('Flac'));

      expect(result.current.transcodeOutput).toBe('/exports/my-own-name.opus');
      expect(result.current.transcodeRangeA).toBe('0:05.000');
    });

    it('takes the active A-B loop into the dialog when it opens', () => {
      const props: UseTranscodeManagerProps = {
        ...createProps(),
        filePath: '',
        currentPlayingTrack: playing,
        loopPointA: 5000,
        loopPointB: 9000,
        isExportOpen: false,
      };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });

      rerender({ ...props, isExportOpen: true });

      expect(result.current.transcodeApplyRange).toBe(true);
      expect(result.current.transcodeOutput).toBe('/music/Album/song_loop_5000-9000.opus');
    });

    it('offers the defaults again the next time the dialog opens', () => {
      const props: UseTranscodeManagerProps = { ...createProps(), filePath: '', currentPlayingTrack: playing, isExportOpen: false };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });
      rerender({ ...props, isExportOpen: true });
      act(() => result.current.setTranscodeOutput('/exports/typed.opus'));
      rerender({ ...props, isExportOpen: false });

      rerender({ ...props, currentPlayingTrack: makeTrack('/music/other.mp3'), isExportOpen: true });

      expect(result.current.transcodeOutput).toBe('/music/other.opus');
    });

    it('keeps the range and output the loop editor prepared when it opens the dialog', () => {
      const props: UseTranscodeManagerProps = { ...createProps(), isExportOpen: false };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });

      act(() => result.current.handleExportLoopFromModal(10_000, 25_000));
      rerender({ ...props, isExportOpen: true });

      expect(result.current.transcodeOutput).toBe('/path/to/audio_loop_10000-25000.opus');
      expect(result.current.transcodeRangeB).toBe('0:25.000');
    });

    it('uses the folder of the last destination when there is no source', async () => {
      invokeMock.mockImplementation(async (cmd: string) =>
        cmd === 'pick_save_destination' ? '/exports/mixes/set.opus' : undefined,
      );
      const props: UseTranscodeManagerProps = { ...createProps(), filePath: '', isExportOpen: false };
      const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });

      await act(async () => {
        await result.current.handlePickTranscodeDestination();
      });
      expect(localStorage.getItem(TRANSCODE_LAST_DIR_STORAGE_KEY)).toBe('/exports/mixes');

      act(() => result.current.setTranscodeOutput(''));
      rerender({ ...props, isExportOpen: true });

      expect(result.current.transcodeOutput).toBe('/exports/mixes/converted.opus');
    });
  });
});
