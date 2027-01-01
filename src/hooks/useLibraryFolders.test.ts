import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { useLibraryFolders } from './useLibraryFolders';
import type { LibraryFolder } from '../types/library';

const music: LibraryFolder = { path: '/home/me/Music', track_count: 3, available: true };

interface Backend {
  folders?: LibraryFolder[];
  picked?: string | null;
  startupSetting?: string | null;
}

function mockBackend({ folders = [], picked = null, startupSetting = null }: Backend = {}) {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'list_library_folders' || cmd === 'add_library_folder') return folders;
    if (cmd === 'pick_folder') return picked;
    if (cmd === 'get_app_setting') return startupSetting;
    return undefined;
  });
}

function setup() {
  const startLibraryCheck = vi.fn(async () => {});
  const loadLibrary = vi.fn(async () => {});
  const hook = renderHook(() => useLibraryFolders({ startLibraryCheck, loadLibrary }));
  return { ...hook, startLibraryCheck, loadLibrary };
}

describe('useLibraryFolders', () => {
  it('checks the folders once at startup', async () => {
    mockBackend({ folders: [music] });
    const { result, rerender, startLibraryCheck } = setup();
    await waitFor(() => expect(startLibraryCheck).toHaveBeenCalledWith({ onlyIfChanged: true }));
    rerender();
    expect(startLibraryCheck).toHaveBeenCalledTimes(1);
    expect(result.current.libraryFolders).toEqual([music]);
  });

  it('skips the startup check when it is switched off', async () => {
    mockBackend({ folders: [music], startupSetting: 'false' });
    const { result, startLibraryCheck } = setup();
    await waitFor(() => expect(result.current.libraryFolders).toEqual([music]));
    expect(result.current.checkLibraryOnStartup).toBe(false);
    expect(startLibraryCheck).not.toHaveBeenCalled();
  });

  it('watches the folders unless that was switched off, and saves the switch', async () => {
    mockBackend({ folders: [music] });
    const { result } = setup();
    await waitFor(() => expect(result.current.libraryFolders).toEqual([music]));
    expect(result.current.watchLibraryFolders).toBe(true);

    act(() => result.current.handleToggleWatchLibraryFolders(false));
    expect(result.current.watchLibraryFolders).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'library_watch_folders', value: 'false' });
  });

  it('puts a switch back when it could not be saved', async () => {
    mockBackend({ folders: [music] });
    const { result } = setup();
    await waitFor(() => expect(result.current.libraryFolders).toEqual([music]));

    invokeMock.mockRejectedValue(new Error('database is locked'));
    await act(async () => result.current.handleToggleWatchLibraryFolders(false));
    await waitFor(() => expect(result.current.watchLibraryFolders).toBe(true));
  });

  it('adds the picked folder and checks it', async () => {
    mockBackend({ picked: '/home/me/Music' });
    const { result, startLibraryCheck } = setup();
    await act(() => result.current.handleAddLibraryFolder());
    expect(invokeMock).toHaveBeenCalledWith('add_library_folder', { path: '/home/me/Music' });
    expect(startLibraryCheck).toHaveBeenCalledWith();
  });

  it('does nothing when the folder dialog is cancelled', async () => {
    mockBackend({ picked: null });
    const { result, startLibraryCheck } = setup();
    await act(() => result.current.handleAddLibraryFolder());
    expect(invokeMock).not.toHaveBeenCalledWith('add_library_folder', expect.anything());
    expect(startLibraryCheck).not.toHaveBeenCalled();
  });

  it('says which stored folder already covers the picked one', async () => {
    mockBackend({ folders: [music], picked: '/home/me/Music/Anime', startupSetting: 'false' });
    const { result } = setup();
    await waitFor(() => expect(result.current.libraryFolders).toEqual([music]));
    await act(() => result.current.handleAddLibraryFolder());
    expect(result.current.libraryFolderCoveredBy).toBe('/home/me/Music');
  });

  it('detects covered Windows subfolders regardless of casing', async () => {
    const winMusic: LibraryFolder = { path: 'C:\\Users\\me\\Music', track_count: 5, available: true };
    mockBackend({ folders: [winMusic], picked: 'c:\\users\\me\\music\\Anime', startupSetting: 'false' });
    const { result } = setup();
    await waitFor(() => expect(result.current.libraryFolders).toEqual([winMusic]));
    await act(() => result.current.handleAddLibraryFolder());
    expect(result.current.libraryFolderCoveredBy).toBe('C:\\Users\\me\\Music');
  });

  it('removes a folder and reloads the library', async () => {
    mockBackend();
    const { result, loadLibrary } = setup();
    await act(() => result.current.handleRemoveLibraryFolder(music.path));
    expect(invokeMock).toHaveBeenCalledWith('remove_library_folder', { path: music.path });
    expect(loadLibrary).toHaveBeenCalledTimes(1);
  });

  it('keeps the error of a failed action for the settings window', async () => {
    mockBackend();
    const { result, startLibraryCheck } = setup();
    startLibraryCheck.mockRejectedValueOnce(new Error('disk gone'));
    await act(() => result.current.handleCheckLibraryFolders());
    expect(result.current.libraryFoldersError).toBe('disk gone');
    expect(result.current.libraryFoldersBusy).toBe(false);
  });
});
