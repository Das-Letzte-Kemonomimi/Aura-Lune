// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { broadcastTrackUpdate } from '../../../state/trackUpdates';
import { invokeMock } from '../../../test/ipcMock';
import type { AlbumRecord, TrackRecord } from '../../../types/player';
import { LibraryAlbumDetail, type LibraryAlbumDetailProps } from './LibraryAlbumDetail';

const loc = getTranslations('en');

const sampleAlbum: AlbumRecord = {
  id: 42,
  title: 'Night Drive',
  album_artist: 'Synth Wave',
  year: 2024,
  cover_path: null,
};

function makeTrack(id: number, title: string, overrides: Partial<TrackRecord> = {}): TrackRecord {
  return {
    id,
    title,
    artist: 'Synth Wave',
    album_artist: 'Synth Wave',
    album_id: sampleAlbum.id,
    path: `/music/night-drive/${id}.flac`,
    duration_ms: 180_000,
    format: 'FLAC',
    sample_rate: 44100,
    channels: 2,
    disc_no: 1,
    track_no: id,
    bit_depth: 16,
    file_size: 10_000,
    modified_time: 1000,
    is_favorite: false,
    ...overrides,
  };
}

function makeProps(overrides: Partial<LibraryAlbumDetailProps> = {}): LibraryAlbumDetailProps {
  return {
    selectedAlbumDetail: sampleAlbum,
    libraryVersion: 0,
    activeTrackId: null,
    currentPlayingTrack: null,
    loc,
    handleBackFromAlbumDetail: vi.fn(),
    handleOpenCoverPicker: vi.fn(),
    handlePlayAlbum: vi.fn(),
    handleAddAlbumToQueue: vi.fn(),
    handleShuffleAll: vi.fn(),
    handleOpenContainingFolder: vi.fn(),
    handlePlayLibraryTrack: vi.fn(),
    handleToggleFavorite: vi.fn(),
    handleAddTrackToQueue: vi.fn(),
    setTagEditorTrack: vi.fn(),
    openCreateStemProject: vi.fn(),
    ...overrides,
  };
}

describe('LibraryAlbumDetail', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
  });

  afterEach(cleanup);

  it('fetches and sorts album tracks via get_album_tracks', async () => {
    const disc2 = makeTrack(3, 'Bonus Track', { disc_no: 2, track_no: 1 });
    const track2 = makeTrack(2, 'Second Song', { disc_no: 1, track_no: 2 });
    const track1 = makeTrack(1, 'Opening Song', { disc_no: 1, track_no: 1 });
    invokeMock.mockResolvedValue([disc2, track2, track1]);

    render(<LibraryAlbumDetail {...makeProps()} />);

    expect(screen.getByText(loc.common.loading)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Opening Song')).toBeTruthy();
    });

    expect(invokeMock).toHaveBeenCalledWith('get_album_tracks', { albumId: sampleAlbum.id });
    const rows = screen.getAllByRole('row').slice(1);
    const orderedText = rows.map((row) => row.textContent ?? '');
    expect(orderedText.findIndex((text) => text.includes('Opening Song'))).toBeLessThan(
      orderedText.findIndex((text) => text.includes('Second Song')),
    );
    expect(orderedText.findIndex((text) => text.includes('Second Song'))).toBeLessThan(
      orderedText.findIndex((text) => text.includes('Bonus Track')),
    );
  });

  it('updates favourite state on fetched tracks when broadcastTrackUpdate fires', async () => {
    invokeMock.mockResolvedValue([makeTrack(1, 'Opening Song', { is_favorite: false })]);

    render(<LibraryAlbumDetail {...makeProps()} />);
    await waitFor(() => {
      expect(screen.getByText('Opening Song')).toBeTruthy();
    });

    const row = screen.getByText('Opening Song').closest('tr') as HTMLElement;
    expect(within(row).getByRole('button', { name: loc.library.addToFavorites })).toBeTruthy();

    act(() => {
      broadcastTrackUpdate((prev) => prev.map((t) => (t.id === 1 ? { ...t, is_favorite: true } : t)));
    });

    expect(within(row).getByRole('button', { name: loc.library.removeFromFavorites })).toBeTruthy();
  });

  it('says why the songs could not be read, and not that there are none', async () => {
    invokeMock.mockRejectedValue({ code: 'internal', message: 'database is locked' });
    render(<LibraryAlbumDetail {...makeProps()} />);

    expect((await screen.findByRole('alert')).textContent).toContain('database is locked');
    expect(screen.queryByText(loc.library.noAlbumTracks)).toBeNull();
  });

  it('re-fetches album tracks when libraryVersion increments', async () => {
    invokeMock
      .mockResolvedValueOnce([makeTrack(1, 'Old Title')])
      .mockResolvedValueOnce([makeTrack(1, 'Updated Title')]);

    const { rerender } = render(<LibraryAlbumDetail {...makeProps({ libraryVersion: 1 })} />);
    await waitFor(() => {
      expect(screen.getByText('Old Title')).toBeTruthy();
    });

    rerender(<LibraryAlbumDetail {...makeProps({ libraryVersion: 2 })} />);
    await waitFor(() => {
      expect(screen.getByText('Updated Title')).toBeTruthy();
    });
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });
});
