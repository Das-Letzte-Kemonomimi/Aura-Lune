import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { DuplicateFinderModal, type DuplicateGroupDto } from './DuplicateFinderModal';

const sampleGroups: DuplicateGroupDto[] = [
  {
    key: 'Artist - Song',
    count: 2,
    tracks: [
      {
        id: 1,
        path: '/music/artist-song-1.flac',
        title: 'Song',
        artist: 'Artist',
        album_artist: null,
        album_id: 10,
        duration_ms: 180000,
        format: 'flac',
        sample_rate: 44100,
        channels: 2,
        bit_depth: 16,
        file_size: 2048,
        play_count: 1,
      },
      {
        id: 2,
        path: '/music/artist-song-2.mp3',
        title: 'Song',
        artist: 'Artist',
        album_artist: null,
        album_id: 10,
        duration_ms: 180000,
        format: 'mp3',
        sample_rate: 44100,
        channels: 2,
        bit_depth: null,
        file_size: 1024,
        play_count: 0,
      },
    ],
  },
];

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

  it('prompts via ConfirmDialog before removing a duplicate track from the database', async () => {
    const loc = getTranslations('en');
    render(
      <DuplicateFinderModal
        onClose={vi.fn()}
        onPlayTrack={vi.fn()}
        currentLang="en"
      />
    );

    const removeButtons = await waitFor(() =>
      screen.getAllByTitle(loc.duplicateFinder.removeFromDb)
    );
    fireEvent.click(removeButtons[0]);

    expect(invokeMock).not.toHaveBeenCalledWith('delete_track_record', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: loc.common.remove }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('delete_track_record', {
        trackId: 1,
        deleteFile: false,
      });
    });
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
    render(<DuplicateFinderModal onClose={vi.fn()} onPlayTrack={vi.fn()} currentLang="en" />);
    await act(() => vi.advanceTimersByTimeAsync(0));

    const removeFirst = async () => {
      fireEvent.click(screen.getAllByTitle(loc.duplicateFinder.removeFromDb)[0]);
      fireEvent.click(screen.getByRole('button', { name: loc.common.remove }));
      await act(() => vi.advanceTimersByTimeAsync(0));
    };
    await removeFirst();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await removeFirst();
    await act(() => vi.advanceTimersByTimeAsync(2000));

    expect(screen.getByText(fmt(loc.duplicateFinder.removeSuccess, 'Song'))).toBeDefined();
  });
});
