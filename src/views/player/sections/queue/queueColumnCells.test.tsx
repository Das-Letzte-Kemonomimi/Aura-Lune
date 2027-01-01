import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderQueueCell, type QueueCellRow } from './queueColumnCells';
import { makeQueueEnv } from './testQueueEnv';
import type { LibraryColumnId } from '../../../library/sections/libraryColumnsModel';
import { getTranslations } from '../../../../i18n';
import type { TrackRecord } from '../../../../types/library';

afterEach(cleanup);

const loc = getTranslations('en');

const track: TrackRecord = {
  id: 7,
  path: '/music/a/song.flac',
  title: 'Song',
  artist: 'Singer',
  album_artist: null,
  album_id: 1,
  disc_no: 1,
  track_no: 3,
  duration_ms: 200_000,
  format: 'FLAC',
  sample_rate: 96000,
  channels: 2,
  bit_depth: 24,
  file_size: 25_000_000,
  modified_time: 1_700_000_000,
  play_count: 4,
  genre: 'Jazz',
  bpm: 121.6,
  initial_key: 'Am',
  is_favorite: true,
};

const libraryRow: QueueCellRow = {
  item: {
    id: 'q-1',
    track_id: 7,
    uri: '/music/a/song.flac',
    title: 'Song',
    artist: 'Singer',
    album: 'Record',
    duration_ms: 200_000,
  },
  meta: {
    track,
    album: null,
    albumTitle: 'Record',
    cover: null,
    format: 'FLAC',
    sampleRate: 96000,
    bitDepth: 24,
  },
  originalIdx: 0,
  displayIdx: 0,
  trackNumber: 1,
  isCurrent: false,
  isSelected: false,
  compact: false,
  showCovers: true,
  artistShown: true,
  albumShown: true,
};

/** A song of a streaming provider with this quality label. */
const streamRow = (format = 'YT - STREAM', sampleRate?: number): QueueCellRow => ({
  ...libraryRow,
  item: { ...libraryRow.item, id: 'q-2', track_id: null, uri: 'auralune-provider://youtube/track/abc', title: 'Radio Mix', artist: '', album: null },
  meta: { track: undefined, album: null, albumTitle: null, cover: null, format, sampleRate, bitDepth: undefined },
});

function cell(id: LibraryColumnId, row: QueueCellRow, env = makeQueueEnv().env) {
  return render(<div>{renderQueueCell(id, row, env)}</div>);
}

describe('renderQueueCell', () => {
  it('shows the position, album and duration from the queue item', () => {
    const { env } = makeQueueEnv();
    const { container } = render(
      <div>
        <div data-testid="index">{renderQueueCell('index', { ...libraryRow, trackNumber: 5 }, env)}</div>
        <div data-testid="album">{renderQueueCell('album', libraryRow, env)}</div>
        <div data-testid="duration">{renderQueueCell('duration', libraryRow, env)}</div>
      </div>,
    );
    expect(container.querySelector('[data-testid="index"]')?.textContent).toBe('5');
    expect(container.querySelector('[data-testid="album"]')?.textContent).toBe('Record');
    expect(container.querySelector('[data-testid="duration"]')?.textContent).toBe('3:20');
  });

  it('falls back to Unknown Artist and a dash for items without metadata', () => {
    const { env } = makeQueueEnv();
    const { container } = render(
      <div>
        <div data-testid="artist">{renderQueueCell('artist', streamRow(), env)}</div>
        <div data-testid="album">{renderQueueCell('album', streamRow(), env)}</div>
      </div>,
    );
    expect(container.querySelector('[data-testid="artist"]')?.textContent).toBe(loc.player.unknownArtist);
    expect(container.querySelector('[data-testid="album"]')?.textContent).toBe('—');
  });

  it('puts artist and album under the title only when their columns are hidden', () => {
    const { rerender } = cell('title', libraryRow);
    expect(screen.queryByText('Singer • Record')).toBeNull();

    rerender(<div>{renderQueueCell('title', { ...libraryRow, artistShown: false, albumShown: false }, makeQueueEnv().env)}</div>);
    expect(screen.getByText('Singer • Record')).toBeTruthy();
  });

  it('marks hi-res library files and reads the quality line from the item', () => {
    cell('quality', libraryRow);
    expect(screen.getByText('FLAC Hi-Res')).toBeTruthy();
    const detail = screen.getByText('96 kHz / 24-bit');
    expect(detail).toBeTruthy();
    expect(detail.getAttribute('title')).toBe('96 kHz / 24-bit');
  });

  it('shows the stream format label without a quality line', () => {
    cell('quality', streamRow());
    expect(screen.getByText('YT - STREAM')).toBeTruthy();
    expect(screen.queryByText(/kHz/)).toBeNull();
  });

  it('says the sample rate of a provider track once, on the quality line', () => {
    cell('quality', streamRow('YT - OPUS 256kbps 48kHz · Premium', 48000));
    expect(screen.getByText('YT - OPUS 256kbps · Premium')).toBeTruthy();
    expect(screen.getByText('48 kHz')).toBeTruthy();
  });

  it('keeps the whole provider label and drops the quality line in a compact row', () => {
    cell('quality', { ...streamRow('YT - OPUS 145kbps 48kHz', 48000), compact: true });
    expect(screen.getByText('YT - OPUS 145kbps 48kHz')).toBeTruthy();
    expect(screen.queryByText('48 kHz')).toBeNull();
  });

  it('renders library-only columns for a library track and a dash for other items', () => {
    cell('genre', libraryRow);
    expect(screen.getByText('Jazz')).toBeTruthy();
    cleanup();
    cell('bpm', libraryRow);
    expect(screen.getByText('122')).toBeTruthy();
    cleanup();
    cell('genre', streamRow());
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('opens the containing folder from a local path but not from a stream', () => {
    const { env, actions } = makeQueueEnv();
    const { unmount } = cell('path', libraryRow, env);
    fireEvent.click(screen.getByRole('button', { name: /song\.flac/ }));
    expect(actions.openFolder).toHaveBeenCalledWith('/music/a/song.flac', expect.anything());
    unmount();

    cell('path', streamRow(), env);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers play next, remove and the row menu', () => {
    const { env, actions } = makeQueueEnv();
    cell('actions', { ...libraryRow, originalIdx: 3 }, env);

    fireEvent.click(screen.getByRole('button', { name: loc.queue.playNext }));
    expect(actions.playNext).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole('button', { name: loc.queue.remove }));
    expect(actions.remove).toHaveBeenCalledWith('q-1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: loc.queue.moreActions }));
    expect(actions.openMenu).toHaveBeenCalledWith(
      expect.objectContaining({ item: libraryRow.item, originalIdx: 3 }),
      expect.objectContaining({ top: 0, left: 0 }),
      true,
    );
  });
});
