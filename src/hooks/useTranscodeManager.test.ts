import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import {
  TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY,
  TRANSCODE_LAST_DIR_STORAGE_KEY,
  useTranscodeManager,
  type UseTranscodeManagerProps,
} from './useTranscodeManager';
import { getTranslations } from '../i18n';
import { fmt } from '../utils/fmt';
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

/**
 * Answers backend commands by name. Unless `answers` says otherwise, the export target is free and
 * the export is saved there.
 */
function answerCommands(answers: Record<string, unknown> = {}) {
  const all: Record<string, unknown> = { check_export_target: { status: 'free' }, ...answers };
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) =>
    cmd === 'transcode_file' && !(cmd in all) ? args?.outputPath : all[cmd]);
}

/** The arguments of each call of a command. */
const callsOf = (command: string) => invokeMock.mock.calls.filter(([cmd]) => cmd === command).map(([, args]) => args);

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
    answerCommands();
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

    answerCommands({ get_library_track: rendered });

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
      if (cmd === 'check_export_target') return Promise.resolve({ status: 'free' });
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
    await act(async () => {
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

    answerCommands({ get_library_track: rendered });

    await act(async () => {
      await result.current.handleTranscode();
    });

    expect(props.handleAddTrackToQueue).toHaveBeenCalledWith(rendered);
  });

  it('uses the name that was really saved when the chosen one was taken meanwhile', async () => {
    const props = createProps();
    const saved = '/music/song (2).opus';
    answerCommands({ transcode_file: saved });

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

  it('exports to the end of the track when B is cleared while a loop is active', async () => {
    const props: UseTranscodeManagerProps = { ...createProps(), loopPointA: 5000, loopPointB: 9000, isExportOpen: false };
    const { result, rerender } = renderHook((p) => useTranscodeManager(p), { initialProps: props });
    rerender({ ...props, isExportOpen: true });

    act(() => result.current.setTranscodeRangeB(''));
    act(() => result.current.updateTranscodeOutputFilename());
    expect(result.current.transcodeOutput).toBe('/path/to/audio_loop_5000-end.opus');

    await act(() => result.current.handleTranscode());
    expect(callsOf('transcode_file')).toEqual([
      expect.objectContaining({ timeRange: { start_ms: 5000, end_ms: null } }),
    ]);
  });

  describe('switching the range on by hand', () => {
    it('fills empty fields from the active loop', () => {
      const { result } = renderHook(() => useTranscodeManager({ ...createProps(), loopPointA: null, loopPointB: 9000 }));

      act(() => result.current.setTranscodeApplyRange(true));

      expect(result.current.transcodeRangeA).toBe('0:00.000');
      expect(result.current.transcodeRangeB).toBe('0:09.000');
    });

    it('keeps a typed range, with its open end', () => {
      const { result } = renderHook(() => useTranscodeManager({ ...createProps(), loopPointA: 5000, loopPointB: 9000 }));
      act(() => result.current.setTranscodeRangeA('0:20.000'));

      act(() => result.current.setTranscodeApplyRange(true));

      expect(result.current.transcodeRangeA).toBe('0:20.000');
      expect(result.current.transcodeRangeB).toBe('');
    });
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

  describe('when a file is already at the output path', () => {
    const FREE_PATH = '/path/to/audio (2).opus';
    const exists = { check_export_target: { status: 'exists', free_path: FREE_PATH } };

    async function startExport(output = '/path/to/audio.opus') {
      const props = createProps();
      const view = renderHook(() => useTranscodeManager(props));
      act(() => view.result.current.setTranscodeOutput(output));
      await act(() => view.result.current.handleTranscode());
      return { ...view, props };
    }

    it('asks before it renders anything', async () => {
      answerCommands(exists);
      const { result, props } = await startExport();

      expect(callsOf('check_export_target')).toEqual([
        { inputPath: '/path/to/audio.flac', outputPath: '/path/to/audio.opus' },
      ]);
      expect(callsOf('transcode_file')).toEqual([]);
      expect(result.current.isTranscoding).toBe(false);
      expect(props.showMessage).not.toHaveBeenCalled();
      expect(result.current.exportConflict).toMatchObject({
        path: '/path/to/audio.opus',
        freePath: FREE_PATH,
        replaceable: true,
      });
    });

    it('replaces the file once the user agrees', async () => {
      answerCommands(exists);
      const { result } = await startExport();

      await act(() => result.current.handleReplaceExportTarget());

      expect(callsOf('transcode_file')).toMatchObject([{ outputPath: '/path/to/audio.opus', allowOverwrite: true }]);
      expect(result.current.exportConflict).toBeNull();
    });

    it('keeps both files under the free name', async () => {
      answerCommands(exists);
      const { result, props } = await startExport();

      await act(() => result.current.handleKeepBothExports());

      expect(callsOf('transcode_file')).toMatchObject([{ outputPath: FREE_PATH, allowOverwrite: false }]);
      expect(callsOf('scan_paths')).toEqual([{ paths: [FREE_PATH] }]);
      expect(props.showMessage).toHaveBeenLastCalledWith(fmt(loc.notifications.transcodeSuccessMsg, FREE_PATH));
      expect(result.current.exportConflict).toBeNull();
    });

    it('renders nothing when the user cancels', async () => {
      answerCommands(exists);
      const { result } = await startExport();

      act(() => result.current.dismissExportConflict());

      expect(result.current.exportConflict).toBeNull();
      expect(callsOf('transcode_file')).toEqual([]);
    });

    it('never offers to replace a song of the library', async () => {
      answerCommands({ check_export_target: { status: 'protected', free_path: FREE_PATH } });
      const { result } = await startExport();

      expect(result.current.exportConflict).toMatchObject({ replaceable: false, freePath: FREE_PATH });
      await act(() => result.current.handleReplaceExportTarget());
      expect(callsOf('transcode_file')).toEqual([]);
    });

    it('offers no second name where only the picked one can be used', async () => {
      answerCommands({ check_export_target: { status: 'exists', free_path: null } });
      const { result } = await startExport();

      expect(result.current.exportConflict).toMatchObject({ replaceable: true, freePath: null });
      await act(() => result.current.handleKeepBothExports());
      expect(callsOf('transcode_file')).toEqual([]);

      await act(() => result.current.handleReplaceExportTarget());
      expect(callsOf('transcode_file')).toMatchObject([{ outputPath: '/path/to/audio.opus', allowOverwrite: true }]);
    });

    it('asks about the file of a loop export too, under the name of the current range', async () => {
      answerCommands(exists);
      const { result } = renderHook(() => useTranscodeManager(createProps()));
      act(() => result.current.handleExportLoopFromModal(10_000, 25_000));
      act(() => result.current.setTranscodeRangeB('0:30.000'));

      await act(() => result.current.handleTranscode());

      expect(result.current.exportConflict?.path).toBe('/path/to/audio_loop_10000-30000.opus');
      expect(callsOf('transcode_file')).toEqual([]);
    });

    it('forbids overwriting when the path was free, so a file that appears later is kept', async () => {
      await startExport();
      expect(callsOf('transcode_file')).toMatchObject([{ outputPath: '/path/to/audio.opus', allowOverwrite: false }]);
    });

    it('reports a target that cannot be checked and does not render', async () => {
      invokeMock.mockRejectedValue({ code: 'validation', message: 'The target is a folder' });
      const { result, props } = await startExport();

      expect(props.showMessage).toHaveBeenCalledWith(expect.stringContaining('The target is a folder'), true);
      expect(callsOf('transcode_file')).toEqual([]);
      expect(result.current.isTranscoding).toBe(false);
    });
  });

  describe('a path from the system save dialog', () => {
    const PICKED = '/exports/set.opus';
    const existing = { status: 'exists', free_path: '/exports/set (2).opus' };

    async function pick(target: unknown) {
      answerCommands({ pick_save_destination: PICKED, check_export_target: target });
      const view = renderHook(() => useTranscodeManager(createProps()));
      await act(() => view.result.current.handlePickTranscodeDestination());
      expect(view.result.current.transcodeOutput).toBe(PICKED);
      return view;
    }

    it('is not asked about again when that dialog confirmed replacing the file', async () => {
      const { result } = await pick(existing);

      await act(() => result.current.handleTranscode());

      expect(result.current.exportConflict).toBeNull();
      expect(callsOf('transcode_file')).toMatchObject([{ outputPath: PICKED, allowOverwrite: true }]);
    });

    it('is asked about when the file appeared only after the dialog', async () => {
      const { result } = await pick({ status: 'free' });
      answerCommands({ check_export_target: existing });

      await act(() => result.current.handleTranscode());

      expect(result.current.exportConflict?.path).toBe(PICKED);
      expect(callsOf('transcode_file')).toEqual([]);
    });

    it('is still not replaced when it is a song of the library', async () => {
      const { result } = await pick({ ...existing, status: 'protected' });

      await act(() => result.current.handleTranscode());

      expect(result.current.exportConflict?.replaceable).toBe(false);
      expect(callsOf('transcode_file')).toEqual([]);
    });

    it('confirms only one export and only that path', async () => {
      const { result } = await pick(existing);
      act(() => result.current.setTranscodeOutput('/exports/other.opus'));
      await act(() => result.current.handleTranscode());
      expect(result.current.exportConflict?.path).toBe('/exports/other.opus');
      act(() => result.current.dismissExportConflict());

      act(() => result.current.setTranscodeOutput(PICKED));
      await act(() => result.current.handleTranscode());
      expect(callsOf('transcode_file')).toHaveLength(1);

      await act(() => result.current.handleTranscode());
      expect(result.current.exportConflict?.path).toBe(PICKED);
      expect(callsOf('transcode_file')).toHaveLength(1);
    });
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
