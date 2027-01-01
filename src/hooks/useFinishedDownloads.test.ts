import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { downloadJobsStore } from '../state/volatileStores';
import type { YtDlpJobDto, YtDlpJobItemDto } from '../types/downloads';
import { DOWNLOADS_WINDOW_ACTIONS } from './downloadsWindowActions';
import { useDownloadsManager } from './useDownloadsManager';
import { useFinishedDownloads, YTDLP_ITEM_DONE_EVENT } from './useFinishedDownloads';

type Listener = (event: { payload: unknown }) => void;
const listeners = vi.hoisted(() => new Set<{ name: string; cb: Listener }>());

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: Listener) => {
    const listener = { name, cb };
    listeners.add(listener);
    return Promise.resolve(() => listeners.delete(listener));
  }),
}));

function makeJob(overrides: Partial<YtDlpJobDto>): YtDlpJobDto {
  return {
    id: 'ytdlp-1',
    url: 'https://music.youtube.com/watch?v=abc',
    title: 'Sample Song',
    dest_dir: '/music',
    format: 'best',
    bitrate: '0',
    folder_structure: 'playlist',
    is_playlist: true,
    max_items: null,
    selected_indices: [],
    state: 'Completed',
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

function makeItem(file_path: string): YtDlpJobItemDto {
  return {
    id: file_path,
    external_id: null,
    title: 'Sample Song',
    state: 'Completed',
    percent: 100,
    downloaded_bytes: 1024,
    total_bytes: 1024,
    speed_bytes_per_sec: null,
    eta_seconds: 0,
    file_path,
    format: 'OPUS',
    track: null,
    error: null,
  };
}

/** Sends the event to every window, like the backend. */
async function finish(job_id: string, paths: string[]) {
  await act(async () => {
    for (const path of paths) {
      for (const { name, cb } of listeners) {
        if (name === YTDLP_ITEM_DONE_EVENT) cb({ payload: { job_id, item: makeItem(path) } });
      }
    }
  });
}

/** What the listener chose last, in whichever window. */
const choices = { ytdlp_auto_play_first: 'false', ytdlp_auto_queue: 'false' };

async function mountMainWindow() {
  const playItem = vi.fn();
  const queueItem = vi.fn(async () => {});
  const onLibraryUpdated = vi.fn();
  renderHook(() => useFinishedDownloads({ playItem, queueItem }, onLibraryUpdated));
  await waitFor(() => expect(listeners.size).toBeGreaterThan(0));
  const pathsOf = (mock: { mock: { calls: unknown[][] } }) =>
    mock.mock.calls.map(([item]) => (item as YtDlpJobItemDto).file_path);
  return { played: () => pathsOf(playItem), queued: () => pathsOf(queueItem), onLibraryUpdated };
}

describe('useFinishedDownloads', () => {
  beforeEach(() => {
    downloadJobsStore.reset();
    Object.assign(choices, { ytdlp_auto_play_first: 'false', ytdlp_auto_queue: 'false' });
    invokeMock.mockImplementation(async (command: string, args?: { key?: string }) => {
      if (command === 'get_app_setting') return Object.entries(choices).find(([key]) => key === args?.key)?.[1] ?? null;
      if (command === 'ytdlp_list_jobs') return [];
      return null;
    });
  });

  it('plays the first song and queues the others', async () => {
    Object.assign(choices, { ytdlp_auto_play_first: 'true', ytdlp_auto_queue: 'true' });
    const main = await mountMainWindow();

    await finish('ytdlp-1', ['/music/1.opus', '/music/2.opus', '/music/3.opus']);

    expect(main.played()).toEqual(['/music/1.opus']);
    expect(main.queued()).toEqual(['/music/2.opus', '/music/3.opus']);
    expect(main.onLibraryUpdated).toHaveBeenCalledTimes(3);
  });

  it('only reloads the library when neither is wanted', async () => {
    const main = await mountMainWindow();

    await finish('ytdlp-1', ['/music/1.opus']);

    expect([...main.played(), ...main.queued()]).toEqual([]);
    expect(main.onLibraryUpdated).toHaveBeenCalledOnce();
  });

  it('queues a song once while the pop-out window is open, as chosen there', async () => {
    const main = await mountMainWindow();
    renderHook(() => useDownloadsManager(DOWNLOADS_WINDOW_ACTIONS));
    await act(async () => {});
    choices.ytdlp_auto_queue = 'true';

    await finish('ytdlp-1', ['/music/1.opus']);

    expect(main.queued()).toEqual(['/music/1.opus']);
    expect(invokeMock).not.toHaveBeenCalledWith('add_uris_to_queue', expect.anything());
  });

  describe('a second download of the same address', () => {
    async function finishSecond(earlier: Partial<YtDlpJobDto>, paths: string[]) {
      Object.assign(choices, { ytdlp_auto_play_first: 'true', ytdlp_auto_queue: 'true' });
      const main = await mountMainWindow();
      downloadJobsStore.set([
        makeJob({ id: 'first', items: [makeItem('/music/1.opus')], ...earlier }),
        makeJob({ id: 'second', state: 'Downloading' }),
      ]);
      await finish('second', paths);
      return main;
    }

    it('neither plays nor queues the songs that an unfinished download delivered', async () => {
      const main = await finishSecond(
        { completed_items: 1, total_items: 3 },
        ['/music/1.opus', '/music/2.opus', '/music/3.opus'],
      );

      expect(main.played()).toEqual(['/music/2.opus']);
      expect(main.queued()).toEqual(['/music/3.opus']);
    });

    it('plays again when the first download was complete', async () => {
      const main = await finishSecond({ completed_items: 1, total_items: 1 }, ['/music/1.opus']);

      expect(main.played()).toEqual(['/music/1.opus']);
    });
  });
});
