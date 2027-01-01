import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { toastsStore } from '../state/volatileStores';
import type { TrackRecord } from '../types/library';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
  useShellState,
} from './appContexts';
import { AppProviders } from './AppProviders';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)), emit: vi.fn() }));

function useAllContexts() {
  return {
    preferences: usePreferencesState(),
    preferencesActions: usePreferencesActions(),
    shell: useShellState(),
    shellActions: useShellActions(),
    modals: useModalState(),
    modalActions: useModalActions(),
    dsp: useDspState(),
    dspActions: useDspActions(),
    playback: usePlaybackState(),
    playbackActions: usePlaybackActions(),
    library: useLibraryState(),
    libraryActions: useLibraryActions(),
  };
}

type Contexts = ReturnType<typeof useAllContexts>;

const IDLE_JOB = { running: false, phase: '', processed: 0, total: 0 };
/** What the backend answers while nothing is stored. */
const ANSWERS = new Map<string, unknown>([
  ['get_equalizer_presets', []],
  ['list_playlists', []],
  ['list_smart_playlists', []],
  ['list_library_folders', []],
  ['get_library_summary', { total_tracks: 0, total_albums: 0, total_duration_ms: 0 }],
  ['get_library_albums_with_stats', []],
  ['get_library_refresh_progress', IDLE_JOB],
  ['get_cover_sync_progress', IDLE_JOB],
]);

async function renderProviders() {
  invokeMock.mockImplementation(async (command) => ANSWERS.get(command));
  const seen: { current: Contexts | null } = { current: null };
  function Probe() {
    seen.current = useAllContexts();
    return null;
  }
  render(
    <AppProviders>
      <Probe />
    </AppProviders>,
  );
  // Start-up settles before anything is compared.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const get = () => {
    if (!seen.current) throw new Error('The probe has not rendered');
    return seen.current;
  };
  return { get };
}

/** The contexts that changed, with the names of the values that did. */
function changedValues(before: Contexts, after: Contexts): string[] {
  return (Object.keys(before) as (keyof Contexts)[]).flatMap((domain) => {
    const old = before[domain] as Record<string, unknown>;
    const now = after[domain] as Record<string, unknown>;
    return old === now ? [] : Object.keys(now).filter((key) => old[key] !== now[key]).map((key) => `${domain}.${key}`);
  });
}

describe('AppProviders', () => {
  afterEach(cleanup);

  it('changes only the dialog state when a dialog opens', async () => {
    const { get } = await renderProviders();
    const before = get();
    act(() => before.modalActions.setIsShortcutsModalOpen(true));
    expect(changedValues(before, get())).toEqual(['modals.isShortcutsModalOpen']);
  });

  it('shows a message without changing any context', async () => {
    const { get } = await renderProviders();
    const before = get();
    act(() => before.preferencesActions.showMessage('Something failed', true));
    expect(toastsStore.get().map((toast) => toast.text)).toEqual(['Something failed']);
    expect(changedValues(before, get())).toEqual([]);
  });

  it('closes the "add to playlist" dialog once the song is in', async () => {
    const { get } = await renderProviders();
    const track = { id: 7, title: 'Song' } as TrackRecord;
    act(() => get().modalActions.openAddToPlaylist(track));
    expect(get().modals.trackToAddToPlaylist).toBe(track);

    await act(() => get().libraryActions.handleAddTrackToPlaylist(3, 7));
    expect(invokeMock).toHaveBeenCalledWith('add_track_to_playlist', { playlistId: 3, trackId: 7 });
    await waitFor(() => expect(get().modals.showPlaylistModal).toBe(false));
  });
});
