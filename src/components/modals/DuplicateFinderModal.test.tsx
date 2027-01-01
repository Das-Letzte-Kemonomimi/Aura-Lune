import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import type { DuplicateGroup } from '../../types/library';
import { DuplicateFinderModal } from './DuplicateFinderModal';

const sampleGroups: DuplicateGroup[] = [
  {
    key: 'Artist - Song',
    count: 3,
    tracks: [
      {
        id: 1,
        path: '/music/artist-song-1.flac',
        title: 'Song',
        duration_ms: 180000,
        format: 'flac',
        sample_rate: 44100,
        bit_depth: 16,
        file_size: 2048,
        play_count: 1,
      },
      {
        id: 2,
        path: '/music/artist-song-2.mp3',
        title: 'Song',
        duration_ms: 180000,
        format: 'mp3',
        sample_rate: 44100,
        bit_depth: null,
        file_size: 1024,
        play_count: 0,
      },
      {
        id: 3,
        path: '/music/artist-song-3.ogg',
        title: 'Song',
        duration_ms: 180000,
        format: 'ogg',
        sample_rate: 44100,
        bit_depth: null,
        file_size: 1024,
        play_count: 0,
      },
    ],
  },
];

/** Presses "Remove entry" in the open question. */
function confirmRemoval() {
  const name = getTranslations('en').duplicateFinder.removeEntry;
  fireEvent.click(within(screen.getByRole('dialog', { name })).getByRole('button', { name }));
}

describe('DuplicateFinderModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'find_duplicate_tracks') return sampleGroups;
      return undefined;
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('sends { filePath } when opening a duplicate track folder', async () => {
    render(
      <DuplicateFinderModal
        onClose={vi.fn()}
        onPlayTrack={vi.fn()}
        onLibraryChanged={vi.fn()}
        currentLang="en"
      />
    );

    const buttons = await waitFor(() =>
      screen.getAllByTitle('Show in file manager')
    );
    fireEvent.click(buttons[0]);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('open_containing_folder', {
        filePath: '/music/artist-song-1.flac',
      });
    });
  });

  it('asks before it removes a file from the library, and keeps the rest of the list', async () => {
    const loc = getTranslations('en');
    render(
      <DuplicateFinderModal
        onClose={vi.fn()}
        onPlayTrack={vi.fn()}
        onLibraryChanged={vi.fn()}
        currentLang="en"
      />
    );

    const removeButtons = await waitFor(() =>
      screen.getAllByTitle(loc.duplicateFinder.removeFromDb)
    );
    fireEvent.click(removeButtons[0]);

    expect(invokeMock).not.toHaveBeenCalledWith('delete_track_record', expect.anything());
    confirmRemoval();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('delete_track_record', {
        trackId: 1,
      });
    });
    await waitFor(() => expect(screen.queryByText('/music/artist-song-1.flac')).toBeNull());
    expect(screen.getByText('/music/artist-song-2.mp3')).toBeTruthy();
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'find_duplicate_tracks')).toHaveLength(1);
  });
});

describe('DuplicateFinderModal removal message', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'find_duplicate_tracks' ? sampleGroups : undefined));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('stays its full time when a second track is removed before the first message has gone', async () => {
    const loc = getTranslations('en');
    render(<DuplicateFinderModal onClose={vi.fn()} onPlayTrack={vi.fn()} onLibraryChanged={vi.fn()} currentLang="en" />);
    await act(() => vi.advanceTimersByTimeAsync(0));

    const removeFirst = async () => {
      fireEvent.click(screen.getAllByTitle(loc.duplicateFinder.removeFromDb)[0]);
      confirmRemoval();
      await act(() => vi.advanceTimersByTimeAsync(0));
    };
    await removeFirst();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await removeFirst();
    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(screen.getByText(fmt(loc.duplicateFinder.removeSuccess, 'Song'))).toBeDefined();
  });
});
