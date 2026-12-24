import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacetsFilterPane, type FacetSelection, type FacetTrack } from './FacetsFilterPane';
import en from '../../locales/en.json';

afterEach(cleanup);

const track = (id: number, values: Partial<FacetTrack>): FacetTrack => ({
  id,
  title: `Track ${id}`,
  artist: 'Orchestra',
  format: 'FLAC',
  duration_ms: 1000,
  ...values,
});

const NONE: FacetSelection = { genre: null, artist: null, album: null, composer: null, format: null, decade: null };

function renderPane(tracks: FacetTrack[], selected: Partial<FacetSelection> = {}, artistsByTrack?: ReadonlyMap<number, string[]>) {
  const onSelect = vi.fn();
  render(<FacetsFilterPane loc={en} tracks={tracks} albums={[]} artistsByTrack={artistsByTrack} selected={{ ...NONE, ...selected }} onSelect={onSelect} />);
  return { onSelect };
}

const column = (name: string) => within(screen.getByRole('group', { name }));

describe('FacetsFilterPane', () => {
  it('counts a track under each of its composers and selects one', () => {
    const { onSelect } = renderPane([track(1, { composer: 'Hisaishi; Sawano' }), track(2, { composer: 'Sawano' }), track(3, {})]);
    const composers = column(en.library.sortComposer);
    expect(composers.getByRole('button', { name: /Hisaishi/ }).textContent).toBe('Hisaishi1');
    expect(composers.getByRole('button', { name: /Sawano/ }).textContent).toBe('Sawano2');

    fireEvent.click(composers.getByRole('button', { name: /Sawano/ }));
    expect(onSelect).toHaveBeenCalledWith({ composer: 'Sawano' });
  });

  it('counts what the other columns leave, whichever was picked first', () => {
    const tracks = [
      track(1, { genre: 'Jazz', year: 1994, format: 'FLAC' }),
      track(2, { genre: 'Jazz', year: 2003, format: 'MP3' }),
      track(3, { genre: 'Rock', year: 1999, format: 'MP3' }),
    ];
    renderPane(tracks, { genre: 'Jazz' });
    expect(column(en.library.format).getByRole('button', { name: /MP3/ }).textContent).toBe('MP31');
    expect(column(en.library.decade).getByRole('button', { name: /1990/ }).textContent).toBe('1990–19991');
    // The genre column itself still offers the other genres.
    expect(column(en.library.sortGenre).getByRole('button', { name: /Rock/ })).toBeTruthy();
  });

  it('lists the canonical artists of a track', () => {
    const credits = new Map([[1, ['Aiko', 'Miwa']], [2, ['Aiko']]]);
    renderPane([track(1, { artist: 'aiko, miwa' }), track(2, { artist: 'AIKO' }), track(3, { artist: 'Uncredited' })], {}, credits);
    const names = column(en.library.sortArtist).getAllByRole('button').slice(1).map((button) => button.textContent);
    expect(names).toEqual(['Aiko2', 'Miwa1', 'Uncredited1']);
  });

  it('clears a value that is clicked again', () => {
    const { onSelect } = renderPane([track(1, { genre: 'Jazz' })], { genre: 'Jazz' });
    fireEvent.click(column(en.library.sortGenre).getByRole('button', { name: /Jazz/ }));
    expect(onSelect).toHaveBeenCalledWith({ genre: null });
  });

  it('shows the composer column only when the library has composer tags', () => {
    renderPane([track(1, {})]);
    expect(screen.queryByRole('group', { name: en.library.sortComposer })).toBeNull();
  });
});
