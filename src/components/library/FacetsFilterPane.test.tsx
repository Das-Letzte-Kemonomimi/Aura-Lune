import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FacetsFilterPane, type FacetTrack } from './FacetsFilterPane';
import en from '../../locales/en.json';

afterEach(cleanup);

const track = (id: number, composer: string | null): FacetTrack => ({
  id,
  title: `Track ${id}`,
  artist: 'Orchestra',
  composer,
  format: 'FLAC',
  duration_ms: 1000,
});

function renderPane(tracks: FacetTrack[]) {
  const onSelectComposer = vi.fn();
  render(
    <FacetsFilterPane
      loc={en}
      tracks={tracks}
      albums={[]}
      selectedFormat={null}
      selectedArtist={null}
      selectedComposer={null}
      selectedAlbumId={null}
      onSelectFormat={vi.fn()}
      onSelectArtist={vi.fn()}
      onSelectComposer={onSelectComposer}
      onSelectAlbumId={vi.fn()}
      onResetAll={vi.fn()}
    />,
  );
  return { onSelectComposer };
}

describe('FacetsFilterPane composers', () => {
  it('counts a track under each of its composers and selects one', () => {
    const { onSelectComposer } = renderPane([track(1, 'Hisaishi; Sawano'), track(2, 'Sawano'), track(3, null)]);
    const column = screen.getByRole('group', { name: en.facetsFilter.composerHeader });

    expect(within(column).getByRole('button', { name: /Hisaishi/ }).textContent).toBe('Hisaishi1');
    expect(within(column).getByRole('button', { name: /Sawano/ }).textContent).toBe('Sawano2');

    fireEvent.click(within(column).getByRole('button', { name: /Sawano/ }));
    expect(onSelectComposer).toHaveBeenCalledWith('Sawano');
  });

  it('shows the composer column only when the library has composer tags', () => {
    renderPane([track(1, null)]);
    expect(screen.queryByRole('group', { name: en.facetsFilter.composerHeader })).toBeNull();
  });
});
