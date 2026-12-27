import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { downloadJobsStore } from '../state/volatileStores';
import type { YtDlpJobDto, YtDlpJobItemDto, YtDlpProbeResultDto } from '../types/downloads';
import {
  upsertDownloadJob,
  useDownloadsManager,
  YTDLP_ITEM_DONE_EVENT,
  YTDLP_PROGRESS_EVENT,
} from './useDownloadsManager';

type Listener = (event: { payload: unknown }) => void;
const listeners = vi.hoisted(() => new Map<string, Listener>());

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: Listener) => {
    listeners.set(name, cb);
    return Promise.resolve(() => listeners.delete(name));
  }),
}));

function makeJob(overrides: Partial<YtDlpJobDto> = {}): YtDlpJobDto {
  return {
    id: 'ytdlp-1',
    url: 'https://music.youtube.com/watch?v=abc',
    title: 'Sample Song',
    dest_dir: '/home/user/Music/Auralune',
    format: 'best',
    bitrate: '0',
    folder_structure: 'playlist',
    is_playlist: false,
    max_items: null,
    selected_indices: [],
    state: 'Pending',
    percent: 0,
    speed_bytes_per_sec: null,
    eta_seconds: null,
    completed_items: 0,
    total_items: 1,
    items: [],
    error: null,
    created_at_ms: 1000,
    completed_at_ms: null,
    ...overrides,
  };
}

function makeItem(overrides: Partial<YtDlpJobItemDto> = {}): YtDlpJobItemDto {
  return {
    id: 'ytdlp-1-item-1',
    external_id: null,
    title: 'Sample Song',
    state: 'Completed',
    percent: 100,
    downloaded_bytes: 1024,
    total_bytes: 1024,
    speed_bytes_per_sec: null,
    eta_seconds: 0,
    file_path: '/home/user/Music/Auralune/Sample Song.opus',
    format: 'OPUS',
    track: null,
    error: null,
    ...overrides,
  };
}

describe('upsertDownloadJob', () => {
  it('appends new jobs and updates existing jobs in place', () => {
    const j1 = makeJob({ id: 'ytdlp-1', percent: 10 });
    const j2 = makeJob({ id: 'ytdlp-2', percent: 0 });
    const added = upsertDownloadJob([j1], j2);
    expect(added.map((j) => j.id)).toEqual(['ytdlp-1', 'ytdlp-2']);

    const updated = upsertDownloadJob(added, makeJob({ id: 'ytdlp-1', percent: 75, state: 'Downloading' }));
    expect(updated.map((j) => j.id)).toEqual(['ytdlp-1', 'ytdlp-2']);
    expect(updated[0].percent).toBe(75);
    expect(updated[0].state).toBe('Downloading');
  });
});

describe('useDownloadsManager', () => {
  beforeEach(() => {
    downloadJobsStore.reset();
    listeners.clear();
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'ytdlp_list_jobs') return [];
      if (cmd === 'tools_get_status') {
        return {
          yt_dlp: { available: true, source: 'managed', version: '2026.1.1', path: '/bin/yt-dlp' },
          deno: { available: true, source: 'managed', version: '2.0.0', path: '/bin/deno' },
        };
      }
      if (cmd === 'get_app_setting') return null;
      if (cmd === 'get_default_music_dir') return '/home/user/Music/Auralune';
      if (cmd === 'ytdlp_probe_url') {
        const result: YtDlpProbeResultDto = {
          url: typeof args?.url === 'string' ? args.url : '',
          title: 'Mix Tape',
          uploader: 'Artist',
          is_playlist: true,
          entries: [
            { index: 1, id: 'a', title: 'Track 1', uploader: 'Artist', duration_sec: 120, url: null, thumbnail: null },
            { index: 2, id: 'b', title: 'Track 2', uploader: 'Artist', duration_sec: 180, url: null, thumbnail: null },
          ],
        };
        return result;
      }
      if (cmd === 'ytdlp_enqueue') return makeJob({ id: 'ytdlp-99', state: 'Downloading' });
      if (cmd === 'ytdlp_cancel') return makeJob({ id: 'ytdlp-99', state: 'Cancelled' });
      if (cmd === 'ytdlp_clear_finished') return 1;
      return undefined;
    });
  });

  it('retries a list with the same limit and chosen songs', async () => {
    const { result } = renderHook(() => useDownloadsManager());

    await act(async () => {
      await result.current.retryJob(makeJob({ is_playlist: true, max_items: 5, selected_indices: [1, 3] }));
    });

    expect(invokeMock).toHaveBeenCalledWith('ytdlp_enqueue', {
      request: expect.objectContaining({ max_items: 5, selected_indices: [1, 3] }),
    });
  });

  describe('when the link changes during a check', () => {
    const answers = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
    const answerFor = (url: string): YtDlpProbeResultDto => ({
      url,
      title: `Title of ${url}`,
      uploader: null,
      is_playlist: false,
      entries: [],
    });

    beforeEach(() => {
      answers.clear();
      invokeMock.mockImplementation((cmd: string, args?: { url: string }) => {
        if (cmd !== 'ytdlp_probe_url') return Promise.resolve(null);
        return new Promise((resolve, reject) => answers.set(args!.url, { resolve, reject }));
      });
    });

    it('ignores the late answer and stays busy until the newest check ends', async () => {
      const { result } = renderHook(() => useDownloadsManager());
      act(() => void result.current.probeUrl('https://a.test'));
      act(() => void result.current.probeUrl('https://b.test'));

      await act(async () => answers.get('https://a.test')!.resolve(answerFor('https://a.test')));
      expect(result.current.probeResult).toBeNull();
      expect(result.current.isProbing).toBe(true);

      await act(async () => answers.get('https://b.test')!.resolve(answerFor('https://b.test')));
      expect(result.current.probeResult?.url).toBe('https://b.test');
      expect(result.current.isProbing).toBe(false);
    });

    it('is free at once after clearing and drops a late result or error', async () => {
      const { result } = renderHook(() => useDownloadsManager());
      act(() => void result.current.probeUrl('https://a.test'));
      act(() => result.current.clearProbe());
      expect(result.current.isProbing).toBe(false);
      await act(async () => answers.get('https://a.test')!.reject(new Error('gone')));
      expect(result.current.probeError).toBeNull();

      act(() => void result.current.probeUrl('https://b.test'));
      act(() => result.current.clearProbe());
      await act(async () => answers.get('https://b.test')!.resolve(answerFor('https://b.test')));
      expect(result.current.probeResult).toBeNull();
    });
  });

  it('probes URLs, enqueues, cancels, and reduces progress events', async () => {
    const { result } = renderHook(() => useDownloadsManager());
    await waitFor(() => expect(result.current.defaultDir).toBe('/home/user/Music/Auralune'));

    await act(async () => {
      await result.current.probeUrl('https://music.youtube.com/playlist?list=PL1');
    });
    expect(result.current.probeResult?.title).toBe('Mix Tape');
    expect(result.current.probeResult?.entries).toHaveLength(2);

    await act(async () => {
      await result.current.enqueue({ url: 'https://music.youtube.com/playlist?list=PL1' });
    });
    expect(downloadJobsStore.get()).toHaveLength(1);
    expect(downloadJobsStore.get()[0].id).toBe('ytdlp-99');

    act(() => {
      listeners.get(YTDLP_PROGRESS_EVENT)?.({
        payload: { job: makeJob({ id: 'ytdlp-99', state: 'Downloading', percent: 62 }) },
      });
    });
    expect(downloadJobsStore.get()[0].percent).toBe(62);

    await act(async () => {
      await result.current.cancelJob('ytdlp-99');
    });
    expect(downloadJobsStore.get()[0].state).toBe('Cancelled');

    await act(async () => {
      await result.current.clearFinished();
    });
    expect(downloadJobsStore.get()).toEqual([]);
  });

  it('plays the first item and queues subsequent items when toggles are enabled', async () => {
    const onLibraryUpdated = vi.fn();
    const onPlayPath = vi.fn();
    const onAddUriToQueue = vi.fn();

    const { result } = renderHook(() =>
      useDownloadsManager({ onLibraryUpdated, onPlayPath, onAddUriToQueue }),
    );
    await waitFor(() => expect(listeners.has(YTDLP_ITEM_DONE_EVENT)).toBe(true));

    act(() => {
      result.current.setAutoPlayFirst(true);
      result.current.setAutoQueue(true);
    });

    act(() => {
      listeners.get(YTDLP_ITEM_DONE_EVENT)?.({
        payload: {
          job_id: 'ytdlp-1',
          item: makeItem({ id: 'i1', file_path: '/music/1.opus' }),
        },
      });
      listeners.get(YTDLP_ITEM_DONE_EVENT)?.({
        payload: {
          job_id: 'ytdlp-1',
          item: makeItem({ id: 'i2', file_path: '/music/2.opus' }),
        },
      });
    });

    expect(onLibraryUpdated).toHaveBeenCalledTimes(2);
    expect(onPlayPath).toHaveBeenCalledTimes(1);
    expect(onPlayPath).toHaveBeenCalledWith('/music/1.opus');
    expect(onAddUriToQueue).toHaveBeenCalledTimes(1);
    expect(onAddUriToQueue).toHaveBeenCalledWith('/music/2.opus');
  });

  describe('a second download of the same address', () => {
    const delivered = makeItem({ id: 'old', file_path: '/music/1.opus' });

    async function deliver(earlier: Partial<YtDlpJobDto>, paths: string[]) {
      const onPlayPath = vi.fn();
      const onAddUriToQueue = vi.fn();
      const { result } = renderHook(() => useDownloadsManager({ onPlayPath, onAddUriToQueue }));
      await waitFor(() => expect(listeners.has(YTDLP_ITEM_DONE_EVENT)).toBe(true));
      act(() => {
        result.current.setAutoPlayFirst(true);
        result.current.setAutoQueue(true);
        downloadJobsStore.set([
          makeJob({ id: 'first', is_playlist: true, state: 'Completed', items: [delivered], ...earlier }),
          makeJob({ id: 'second', is_playlist: true, state: 'Downloading' }),
        ]);
      });
      act(() => {
        for (const file_path of paths) {
          listeners.get(YTDLP_ITEM_DONE_EVENT)?.({
            payload: { job_id: 'second', item: makeItem({ id: file_path, file_path }) },
          });
        }
      });
      return { onPlayPath, onAddUriToQueue };
    }

    it('a retry neither plays nor queues the songs already delivered', async () => {
      const { onPlayPath, onAddUriToQueue } = await deliver(
        { completed_items: 1, total_items: 3 },
        ['/music/1.opus', '/music/2.opus', '/music/3.opus'],
      );

      expect(onPlayPath.mock.calls).toEqual([['/music/2.opus']]);
      expect(onAddUriToQueue.mock.calls).toEqual([['/music/3.opus']]);
    });

    it('plays again when the first download was complete', async () => {
      const { onPlayPath } = await deliver({ completed_items: 1, total_items: 1 }, ['/music/1.opus']);

      expect(onPlayPath.mock.calls).toEqual([['/music/1.opus']]);
    });
  });
});

describe('downloads at once', () => {
  const storedAs = (value: string | null) =>
    invokeMock.mockImplementation((command: string, args?: { key?: string }) =>
      Promise.resolve(command === 'get_app_setting' && args?.key === 'ytdlp_max_concurrency' ? value : null),
    );

  it('loads the saved number and saves a new one', async () => {
    storedAs('2');
    const { result } = renderHook(() => useDownloadsManager({ visible: false }));
    await waitFor(() => expect(result.current.maxConcurrency).toBe(2));

    act(() => result.current.setMaxConcurrency(3));

    expect(result.current.maxConcurrency).toBe(3);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'ytdlp_max_concurrency', value: '3' });
  });

  it('keeps one at a time when the stored value is broken', async () => {
    storedAs('9');
    const { result } = renderHook(() => useDownloadsManager({ visible: false }));
    await act(async () => {});

    expect(result.current.maxConcurrency).toBe(1);
  });
});
