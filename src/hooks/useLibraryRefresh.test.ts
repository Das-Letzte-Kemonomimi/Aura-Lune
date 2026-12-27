import { beforeEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { LIBRARY_REFRESH_PROGRESS_EVENT, useLibraryRefresh } from './useLibraryRefresh';
import en from '../locales/en.json';
import type { Translations } from '../i18n';
import type { LibraryRefreshProgress, LibraryRefreshSummary } from '../types/library';

const listenState = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, cb: (event: { payload: unknown }) => void) => {
    listenState.listeners.set(name, cb);
    return Promise.resolve(() => listenState.listeners.delete(name));
  }),
}));

const loc = en as unknown as Translations;

const summary: LibraryRefreshSummary = {
  tracks_checked: 12,
  tags_reread: 12,
  missing_removed: 1,
  relinked: 2,
  duplicates_merged: 3,
  possible_duplicates: 0,
  unavailable_kept: 0,
  albums_regrouped: 4,
  artists_merged: 5,
  errors: 0,
  backup_path: '/data/backups/library-pre-refresh-1.db',
};

function setup() {
  const loadLibrary = vi.fn(async () => {});
  const showMessage = vi.fn();
  const hook = renderHook(() => useLibraryRefresh({ loadLibrary, showMessage, loc }));
  return { ...hook, loadLibrary, showMessage };
}

beforeEach(() => {
  listenState.listeners.clear();
});

describe('useLibraryRefresh', () => {
  const unchanged: LibraryRefreshSummary = {
    ...summary,
    tags_reread: 0,
    missing_removed: 0,
    relinked: 0,
    duplicates_merged: 0,
    backup_path: null,
  };

  it('keeps quiet after an unchanged startup check but reports a manual one', async () => {
    const { result, loadLibrary } = setup();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'check_library_folders' ? unchanged : undefined));

    await act(() => result.current.startLibraryCheck({ onlyIfChanged: true }));
    expect(result.current.libraryRefreshSummary).toBeNull();

    await act(() => result.current.startLibraryCheck());
    expect(result.current.libraryRefreshSummary).toEqual({ ...unchanged, quick: true });
    expect(loadLibrary).not.toHaveBeenCalled();
  });

  it('reloads the library when a check found changes', async () => {
    const { result, loadLibrary } = setup();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'check_library_folders' ? summary : undefined));

    await act(() => result.current.startLibraryCheck({ onlyIfChanged: true }));

    expect(loadLibrary).toHaveBeenCalledTimes(1);
    expect(result.current.libraryRefreshSummary?.quick).toBe(true);
  });

  it('reloads the library when a check only merged duplicates', async () => {
    const { result, loadLibrary } = setup();
    const merged = { ...unchanged, duplicates_merged: 1 };
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'check_library_folders' ? merged : undefined));

    await act(() => result.current.startLibraryCheck({ onlyIfChanged: true }));

    expect(loadLibrary).toHaveBeenCalledTimes(1);
  });

  it('picks up a refresh that is already running when it mounts', async () => {
    const running: LibraryRefreshProgress = { running: true, phase: 'reading-tags', processed: 4, total: 10 };
    invokeMock.mockResolvedValueOnce(running);
    const { result } = setup();
    await waitFor(() => expect(result.current.libraryRefresh).toEqual(running));
    expect(invokeMock).toHaveBeenCalledWith('get_library_refresh_progress');
  });

  it('follows progress events', async () => {
    const { result } = setup();
    await waitFor(() => expect(listenState.listeners.has(LIBRARY_REFRESH_PROGRESS_EVENT)).toBe(true));
    act(() => {
      listenState.listeners.get(LIBRARY_REFRESH_PROGRESS_EVENT)?.({
        payload: { running: true, phase: 'merging-duplicates', processed: 1, total: 3 },
      });
    });
    expect(result.current.libraryRefresh.phase).toBe('merging-duplicates');
    expect(result.current.libraryRefresh.processed).toBe(1);
  });

  it('runs the refresh, reloads the library and keeps the summary until dismissed', async () => {
    const { result, loadLibrary, showMessage } = setup();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'refresh_library' ? summary : undefined));

    await act(async () => {
      await result.current.startLibraryRefresh();
    });

    expect(invokeMock).toHaveBeenCalledWith('refresh_library');
    expect(loadLibrary).toHaveBeenCalledTimes(1);
    expect(showMessage).toHaveBeenCalledWith(loc.library.refreshLibraryDone);
    expect(result.current.libraryRefreshSummary).toEqual(summary);
    expect(result.current.libraryRefresh.running).toBe(false);

    act(() => result.current.dismissLibraryRefreshSummary());
    expect(result.current.libraryRefreshSummary).toBeNull();
  });

  it('reports a failed refresh as an error and does not reload', async () => {
    const { result, loadLibrary, showMessage } = setup();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'refresh_library') throw { code: 'validation', message: 'A library refresh is already running' };
      return undefined;
    });

    await act(async () => {
      await result.current.startLibraryRefresh();
    });

    expect(loadLibrary).not.toHaveBeenCalled();
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('already running'), true);
    expect(result.current.libraryRefreshSummary).toBeNull();
    expect(result.current.libraryRefresh.running).toBe(false);
  });

  it('keeps the outcome of the cover update until dismissed and leaves the reload to the event', async () => {
    const { result, loadLibrary } = setup();
    const covers = { checked: 7, updated: 5, unchanged: 0, not_found: 2, failed: 0, unanswered: 0, cancelled: false };
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'update_download_covers' ? covers : undefined));

    await act(() => result.current.updateDownloadCovers());

    expect(result.current.releaseCoverSummary).toEqual(covers);
    expect(loadLibrary).not.toHaveBeenCalled();
    expect(result.current.libraryRefresh.running).toBe(false);

    act(() => result.current.dismissReleaseCoverSummary());
    expect(result.current.releaseCoverSummary).toBeNull();
  });
});
