import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacetsFilterPane } from './FacetsFilterPane';
import en from '../../locales/en.json';
import { invokeMock } from '../../test/ipcMock';
import type { FacetColumn, FacetSelection, LibraryFacets } from '../../types/library';

afterEach(cleanup);

const NONE: FacetSelection = { genre: null, artist: null, album: null, composer: null, format: null, decade: null };

const counted = <T extends string | number>(total: number, ...values: Array<[T, number]>): FacetColumn<T> => ({ in_library: true, total, values });
const empty = { in_library: false, total: 3, values: [] };

const facets = (columns: Partial<LibraryFacets> = {}): LibraryFacets => ({
  genre: empty, artist: empty, album: empty, composer: empty, format: empty, decade: empty, ...columns,
});

async function renderPane(columns: Partial<LibraryFacets>, selected: Partial<FacetSelection> = {}) {
  invokeMock.mockResolvedValue(facets(columns));
  const onSelect = vi.fn();
  await act(async () => {
    render(<FacetsFilterPane loc={en} albums={[{ id: 7, title: 'Blue', year: 1994 }]} selected={{ ...NONE, ...selected }} onSelect={onSelect} />);
  });
  return { onSelect };
}

const column = (name: string) => within(screen.getByRole('group', { name }));
const rows = (name: string) => column(name).getAllByRole('button').map((button) => button.textContent);

describe('FacetsFilterPane', () => {
  it('lists the values of a column by name, under the number of all tracks', async () => {
    await renderPane({
      artist: counted(3, ['Miwa', 1], ['Aiko', 2]),
      album: counted(3, [7, 2], [8, 1]),
      decade: counted(3, [1990, 2], [2000, 1]),
    });
    expect(rows(en.library.sortArtist)).toEqual([`${en.facetsFilter.all}3`, 'Aiko2', 'Miwa1']);
    expect(rows(en.library.sortAlbum).slice(1)).toEqual(['#81', 'Blue (1994)2']);
    expect(rows(en.library.decade).slice(1)).toEqual(['2000–20091', '1990–19992']);
  });

  it('asks for counts that fit the selection', async () => {
    await renderPane({ genre: counted(3, ['Jazz', 2]) }, { genre: 'Jazz', decade: 1990 });
    expect(invokeMock).toHaveBeenCalledWith('query_library_facets', { selection: { ...NONE, genre: 'Jazz', decade: 1990 } });
  });

  it('selects a value, and clears it when it is clicked again', async () => {
    const { onSelect } = await renderPane({ genre: counted(3, ['Jazz', 2], ['Rock', 1]) }, { genre: 'Jazz' });
    fireEvent.click(column(en.library.sortGenre).getByRole('button', { name: /Rock/ }));
    expect(onSelect).toHaveBeenCalledWith({ genre: 'Rock' });
    fireEvent.click(column(en.library.sortGenre).getByRole('button', { name: /Jazz/ }));
    expect(onSelect).toHaveBeenCalledWith({ genre: null });
  });

  it('keeps the selection listed when the other columns leave it no tracks', async () => {
    await renderPane({ format: counted(0, ['MP3', 0]) }, { format: 'FLAC' });
    const picked = column(en.library.format).getByRole('button', { name: /FLAC/ });
    expect(picked.textContent).toBe('FLAC0');
    expect(picked.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the composer column only when the library has composer tags', async () => {
    await renderPane({});
    expect(screen.queryByRole('group', { name: en.library.sortComposer })).toBeNull();
    cleanup();
    await renderPane({ composer: counted(3, ['Sawano', 1]) });
    expect(screen.getByRole('group', { name: en.library.sortComposer })).toBeTruthy();
  });

  it('finds a value far down a long column with the search', async () => {
    const many = Array.from({ length: 5000 }, (_, n): [string, number] => [`Artist ${n}`, 1]);
    await renderPane({ artist: counted(5000, ...many) });
    const artists = column(en.library.sortArtist);
    expect(artists.queryByRole('button', { name: /Artist 4321/ })).toBeNull();
    fireEvent.change(screen.getByLabelText(en.facetsFilter.searchArtist), { target: { value: '4321' } });
    expect(artists.getByRole('button', { name: /Artist 4321/ })).toBeTruthy();
  });
});
