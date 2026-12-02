import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlbumTile, type AlbumActions } from './AlbumTiles';
import { getTranslations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/library';
import type { AlbumStats } from './albumModel';

afterEach(cleanup);

const loc = getTranslations('en');

const album: AlbumRecord = {
  id: 1,
  title: 'Test Album',
  album_artist: 'Test Artist',
  year: 2024,
  cover_path: 'data:image/png;base64,iVBORw0KGgo=',
  release_mbid: null,
};

const stats: AlbumStats = {
  trackCount: 10,
  durationMs: 180_000,
  format: 'FLAC',
  hiRes: true,
  playCount: 0,
  heardCount: 0,
};

function makeActions(): AlbumActions {
  return {
    open: vi.fn(),
    play: vi.fn(),
    queue: vi.fn(),
    coverPicker: vi.fn(),
    musicBrainz: vi.fn(),
  };
}

describe('AlbumTile', () => {
  it('opens the album when clicking the cover overlay', () => {
    const actions = makeActions();
    const { container } = render(
      <AlbumTile
        album={album}
        stats={stats}
        durText="3:00"
        playback={null}
        loc={loc}
        actions={actions}
        size="medium"
      />,
    );

    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    const overlay = img!.parentElement!.lastElementChild as HTMLElement;
    fireEvent.click(overlay);

    expect(actions.open).toHaveBeenCalledTimes(1);
    expect(actions.open).toHaveBeenCalledWith(album);
  });

  it('runs cover overlay buttons without opening the album', () => {
    const actions = makeActions();
    render(
      <AlbumTile
        album={album}
        stats={stats}
        durText="3:00"
        playback={null}
        loc={loc}
        actions={actions}
        size="medium"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: `${loc.player.play} ${album.title}` }));
    expect(actions.play).toHaveBeenCalledWith(album);

    fireEvent.click(screen.getByRole('button', { name: loc.library.addToQueue }));
    expect(actions.queue).toHaveBeenCalledWith(album);

    fireEvent.click(screen.getByRole('button', { name: loc.covers.matchCoverTitle }));
    expect(actions.coverPicker).toHaveBeenCalledWith(album);

    expect(actions.open).not.toHaveBeenCalled();
  });
});
