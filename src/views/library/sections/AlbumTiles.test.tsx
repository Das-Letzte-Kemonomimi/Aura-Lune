import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlbumRow, AlbumTile, type AlbumActions } from './AlbumTiles';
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
  years: [2024],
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

  it('shows single and multi-year badges in the bottom metadata row', () => {
    const actions = makeActions();
    const { rerender } = render(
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

    expect(screen.getByText('Test Artist')).toBeTruthy();
    expect(screen.getByText('2024')).toBeTruthy();

    rerender(
      <AlbumTile
        album={{ ...album, year: null }}
        stats={{ ...stats, years: [2010, 2011, 2013] }}
        durText="3:00"
        playback={null}
        loc={loc}
        actions={actions}
        size="medium"
      />,
    );

    const rangeBadge = screen.getByText('2010–2013');
    expect(rangeBadge.getAttribute('title')).toBe(`${loc.library.sortYear}: 2010, 2011, 2013`);

    rerender(
      <AlbumTile
        album={{ ...album, year: null }}
        stats={{ ...stats, years: [] }}
        durText="3:00"
        playback={null}
        loc={loc}
        actions={actions}
        size="medium"
      />,
    );

    expect(screen.queryByText('2024')).toBeNull();
    expect(screen.queryByText('2010–2013')).toBeNull();
  });

  it('renders multi-year badges in AlbumRow list layout', () => {
    const actions = makeActions();
    render(
      <AlbumRow
        album={{ ...album, year: null }}
        stats={{ ...stats, years: [2010, 2015] }}
        durText="3:00"
        playback={null}
        loc={loc}
        actions={actions}
      />,
    );

    const badge = screen.getByText('2010, 2015');
    expect(badge.getAttribute('title')).toBe(`${loc.library.sortYear}: 2010, 2015`);
  });

  it('offers no cover search for the songs without an album', () => {
    const none = { ...album, cover_path: null, is_placeholder: true };
    const shared = { album: none, stats, durText: '3:00', playback: null, loc, actions: makeActions() };
    render(
      <>
        <AlbumTile {...shared} size="medium" />
        <AlbumRow {...shared} />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: loc.library.moreActions }));
    expect(screen.queryByRole('button', { name: loc.covers.matchCoverTitle })).toBeNull();
    expect(screen.queryByRole('button', { name: loc.covers.matchCover })).toBeNull();
    expect(screen.queryByText(loc.covers.matchCover)).toBeNull();
    expect(screen.queryByText('MusicBrainz')).toBeNull();
    expect(screen.queryByRole('button', { name: 'MusicBrainz' })).toBeNull();
  });
});
