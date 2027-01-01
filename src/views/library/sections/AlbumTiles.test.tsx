import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlbumRow, AlbumTile, type AlbumActions } from './AlbumTiles';
import { getTranslations } from '../../../i18n';
import type { AlbumWithStatsRecord } from '../../../types/library';

afterEach(cleanup);

const loc = getTranslations('en');

const album: AlbumWithStatsRecord = {
  id: 1,
  title: 'Test Album',
  album_artist: 'Test Artist',
  year: 2024,
  cover_path: 'data:image/png;base64,iVBORw0KGgo=',
  release_mbid: null,
  track_count: 10,
  duration_ms: 180_000,
  min_year: null,
  format: 'FLAC',
  hi_res: true,
  play_count: 0,
  heard_count: 0,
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
      <AlbumTile album={album} isCurrent={false} loc={loc} actions={actions} />,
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
      <AlbumTile album={album} isCurrent={false} loc={loc} actions={actions} />,
    );

    fireEvent.click(screen.getByRole('button', { name: `${loc.player.play} ${album.title}` }));
    expect(actions.play).toHaveBeenCalledWith(album);

    fireEvent.click(screen.getByRole('button', { name: loc.library.addToQueue }));
    expect(actions.queue).toHaveBeenCalledWith(album);

    fireEvent.click(screen.getByRole('button', { name: loc.covers.matchCoverTitle }));
    expect(actions.coverPicker).toHaveBeenCalledWith(album);

    expect(actions.open).not.toHaveBeenCalled();
  });

  it('shows the earliest year of the tracks, else the year of the album, else none', () => {
    const shared = { isCurrent: false, loc, actions: makeActions() };
    const { rerender } = render(<AlbumTile {...shared} album={album} />);
    expect(screen.getByText('Test Artist')).toBeTruthy();
    expect(screen.getByText('2024')).toBeTruthy();

    rerender(<AlbumTile {...shared} album={{ ...album, min_year: 2010 }} />);
    expect(screen.getByText('2010')).toBeTruthy();
    expect(screen.queryByText('2024')).toBeNull();

    rerender(<AlbumTile {...shared} album={{ ...album, year: null }} />);
    expect(screen.queryByText('2024')).toBeNull();

    rerender(<AlbumRow {...shared} album={{ ...album, min_year: 2010 }} />);
    expect(screen.getByText('2010')).toBeTruthy();
  });

  it('offers no cover search for the songs without an album', () => {
    const none = { ...album, cover_path: null, is_placeholder: true };
    const shared = { album: none, isCurrent: false, loc, actions: makeActions() };
    render(
      <>
        <AlbumTile {...shared} />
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
