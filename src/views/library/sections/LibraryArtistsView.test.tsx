// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import type { ArtistIndexEntry, MergedArtist } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import type { ArtistLibraryItem } from '../LibraryView';
import { LibraryArtistsView, type LibraryArtistsViewProps } from './LibraryArtistsView';

const loc = getTranslations('en');
const text = loc.library.artistMerge;

const artist = (name: string): ArtistLibraryItem => ({
  name, tracks: [], otherTracks: [], albumIds: new Set(), totalDurationMs: 0, totalPlays: 0, sampleCover: null,
});
const entry = (id: number, name: string): ArtistIndexEntry => ({ id, name, primary_track_ids: [id], other_track_ids: [] });

let merged: MergedArtist[];
beforeEach(() => {
  merged = [];
  invokeMock.mockImplementation(async (command: string) => (command === 'list_merged_artists' ? merged : undefined));
});
afterEach(cleanup);

async function openArtist(selectedArtistName: string) {
  const props = {
    loc,
    t: loc,
    albums: [],
    artistIndex: [entry(1, 'TENMON'), entry(2, '天門'), entry(3, 'Aiko'), entry(4, 'Various Artists')],
    // The search of the page hides the other artists; the picker still offers them.
    filteredArtists: [artist(selectedArtistName)],
    artistSortField: 'name',
    artistSortOrder: 'asc',
    librarySearch: '',
    selectedArtistName,
    setSelectedArtistName: vi.fn(),
    loadLibrary: vi.fn(async () => {}),
    showMessage: vi.fn(),
    formatTime: String,
    status: DEFAULT_PLAYBACK_STATUS,
  } as unknown as LibraryArtistsViewProps;
  await act(async () => {
    render(<LibraryArtistsView {...props} />);
  });
  return props;
}

const click = (element: HTMLElement) => act(async () => {
  fireEvent.click(element);
});

describe('merging artists', () => {
  it('lists the artist under the picked one and opens it', async () => {
    const props = await openArtist('TENMON');
    await click(screen.getByRole('button', { name: text.open }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('button', { name: /TENMON/ })).toBeNull();
    expect(dialog.queryByRole('button', { name: /Various Artists/ })).toBeNull();

    fireEvent.change(dialog.getByLabelText(text.search), { target: { value: '門' } });
    expect(dialog.queryByRole('button', { name: /Aiko/ })).toBeNull();
    await click(dialog.getByRole('button', { name: /天門/ }));

    expect(invokeMock).toHaveBeenCalledWith('merge_artists', { name: 'TENMON', into: '天門' });
    expect(props.loadLibrary).toHaveBeenCalled();
    expect(props.setSelectedArtistName).toHaveBeenCalledWith('天門');
    expect(props.showMessage).toHaveBeenCalledWith(fmt(text.merged, 'TENMON', '天門'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the picker open when the merge fails', async () => {
    const props = await openArtist('TENMON');
    invokeMock.mockRejectedValue({ code: 'validation', message: 'Busy' });
    await click(screen.getByRole('button', { name: text.open }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: /Aiko/ }));
    expect(props.showMessage).toHaveBeenCalledWith(expect.stringContaining('Busy'), true);
    expect(props.setSelectedArtistName).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('shows the names merged into the artist and separates them again', async () => {
    merged = [{ name: 'TENMON', shown_as: '天門' }, { name: 'Ai', shown_as: 'Aiko' }];
    const props = await openArtist('天門');
    const names = within(screen.getByRole('group', { name: text.alsoListed }));
    expect(names.queryByText('Ai')).toBeNull();

    merged = [];
    await click(names.getByRole('button', { name: `${text.separate}: TENMON` }));
    expect(invokeMock).toHaveBeenCalledWith('unmerge_artist', { name: 'TENMON' });
    expect(props.loadLibrary).toHaveBeenCalled();
    expect(screen.queryByRole('group', { name: text.alsoListed })).toBeNull();
  });

  it('offers no merge for the placeholder artists', async () => {
    await openArtist('Various Artists');
    expect(screen.queryByRole('button', { name: text.open })).toBeNull();
  });
});
