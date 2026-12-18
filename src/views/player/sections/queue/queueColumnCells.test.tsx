import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderQueueCell, QUEUE_LIBRARY_ACTIONS, type QueueCellEnv, type QueueCellRow } from './queueColumnCells';
import { createLibraryCellEnv } from '../../../library/sections/libraryColumnCells';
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

function makeEnv() {
  const actions = { playNext: vi.fn(), remove: vi.fn(), openFolder: vi.fn(), openMenu: vi.fn() };
  const env: QueueCellEnv = {
    loc,
    actions,
    library: createLibraryCellEnv(loc, QUEUE_LIBRARY_ACTIONS, (ms) => `${Math.round(ms / 1000)}s`, 1_800_000_000),
  };
  return { env, actions };
}

const libraryRow: QueueCellRow = {
  id: 'q-1',
  originalIdx: 0,
  displayIdx: 0,
  trackNumber: 1,
  title: 'Song',
  artist: 'Singer',
  album: 'Record',
  uri: '/music/a/song.flac',
  cover: null,
  format: 'FLAC',
  sampleRate: 96000,
  bitDepth: 24,
  formattedDuration: '3:20',
  track,
  albumRecord: undefined,
  isCurrent: false,
  isSelected: false,
  compact: false,
  showCovers: true,
  artistShown: true,
  albumShown: true,
};

const streamRow: QueueCellRow = {
  ...libraryRow,
  id: 'q-2',
  title: 'Radio Mix',
  artist: '',
  album: null,
  uri: 'auralune-provider://youtube/track/abc',
  format: 'YT - STREAM',
  sampleRate: undefined,
  bitDepth: undefined,
  track: undefined,
};

function cell(id: LibraryColumnId, row: QueueCellRow, env = makeEnv().env) {
  return render(<div>{renderQueueCell(id, row, env)}</div>);
}

describe('renderQueueCell', () => {
  it('shows the position, album and duration from the queue item', () => {
    const { env } = makeEnv();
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
    const { env } = makeEnv();
    const { container } = render(
      <div>
        <div data-testid="artist">{renderQueueCell('artist', streamRow, env)}</div>
        <div data-testid="album">{renderQueueCell('album', streamRow, env)}</div>
      </div>,
    );
    expect(container.querySelector('[data-testid="artist"]')?.textContent).toBe(loc.player.unknownArtist);
    expect(container.querySelector('[data-testid="album"]')?.textContent).toBe('—');
  });

  it('puts artist and album under the title only when their columns are hidden', () => {
    const { rerender } = cell('title', libraryRow);
    expect(screen.queryByText('Singer • Record')).toBeNull();

    rerender(<div>{renderQueueCell('title', { ...libraryRow, artistShown: false, albumShown: false }, makeEnv().env)}</div>);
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
    cell('quality', streamRow);
    expect(screen.getByText('YT - STREAM')).toBeTruthy();
    expect(screen.queryByText(/kHz/)).toBeNull();
  });

  it('says the sample rate of a provider track once, on the quality line', () => {
    cell('quality', { ...streamRow, format: 'YT - OPUS 256kbps 48kHz · Premium', sampleRate: 48000 });
    expect(screen.getByText('YT - OPUS 256kbps · Premium')).toBeTruthy();
    expect(screen.getByText('48 kHz')).toBeTruthy();
  });

  it('keeps the whole provider label and drops the quality line in a compact row', () => {
    cell('quality', { ...streamRow, format: 'YT - OPUS 145kbps 48kHz', sampleRate: 48000, compact: true });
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
    cell('genre', streamRow);
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('opens the containing folder from a local path but not from a stream', () => {
    const { env, actions } = makeEnv();
    const { unmount } = cell('path', libraryRow, env);
    fireEvent.click(screen.getByRole('button', { name: /song\.flac/ }));
    expect(actions.openFolder).toHaveBeenCalledWith('/music/a/song.flac', expect.anything());
    unmount();

    cell('path', streamRow, env);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers play next, remove and the row menu', () => {
    const { env, actions } = makeEnv();
    cell('actions', { ...libraryRow, originalIdx: 3 }, env);

    fireEvent.click(screen.getByRole('button', { name: loc.queue.playNext }));
    expect(actions.playNext).toHaveBeenCalledWith(3, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: loc.queue.remove }));
    expect(actions.remove).toHaveBeenCalledWith('q-1', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: loc.queue.moreActions }));
    expect(actions.openMenu).toHaveBeenCalledWith(3, 'q-1', expect.objectContaining({ top: 0, left: 0 }), expect.anything());
  });
});
