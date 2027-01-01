import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TrackCellEnv, TrackRowActions } from '../../views/library/sections/libraryColumnCells';
import { TrackTableRow, type TrackTableRowProps } from './TrackTableRow';
import { getTranslations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';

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
  sample_rate: 44100,
  channels: 2,
  bit_depth: 16,
  file_size: 25_000_000,
  modified_time: 1_700_000_000,
  play_count: 4,
  genre: 'Jazz',
  bpm: 121.6,
  initial_key: 'Am',
};

const album: AlbumRecord = { id: 1, title: 'Record', album_artist: 'Band', year: 2010, cover_path: null };

function makeEnv() {
  const actions = {
    play: vi.fn(),
    toggleSelected: vi.fn(),
    toggleFavorite: vi.fn(),
    addToQueue: vi.fn(),
    openStats: vi.fn(),
    rate: vi.fn(),
    openFolder: vi.fn(),
    menuEntries: vi.fn(() => []),
  } satisfies TrackRowActions;
  const env: TrackCellEnv = {
    loc,
    actions,
    nowSec: 1_800_000_000,
    listenUnits: { hours: 'h', mins: 'min', secs: 's' },
    relativeLabels: { never: 'never', justNow: 'now', minutesAgo: '{0} min ago', hoursAgo: '{0} h ago', daysAgo: '{0} days ago', oneDayAgo: '1 day ago' },
  };
  return { env, actions };
}

function renderRow(props: Partial<TrackTableRowProps> = {}) {
  const { env, actions } = makeEnv();
  render(
    <TrackTableRow
      track={track}
      index={4}
      position={4}
      rowIndex={6}
      selected={false}
      focusable
      album={album}
      shown={['index', 'title', 'genre', 'bpm', 'key', 'duration', 'plays', 'actions']}
      isCurrent={false}
      compact={false}
      showCovers
      height={44}
      env={env}
      {...props}
    />,
  );
  return { actions, row: screen.getByRole('row') };
}

describe('TrackTableRow', () => {
  it('renders the selection box and one cell per chosen column with its value', () => {
    const { row } = renderRow();
    const cells = within(row).getAllByRole('cell');
    expect(cells).toHaveLength(9);
    expect(cells[1].textContent).toContain('5');
    expect(cells[3].textContent).toContain('Jazz');
    expect(cells[4].textContent).toContain('122');
    expect(cells[5].textContent).toContain('8A');
    expect(cells[6].textContent).toContain('3:20');
  });

  it('puts artist and album in the title subline only when their columns are hidden', () => {
    renderRow();
    expect(screen.getByText('Singer · Record')).toBeTruthy();
    cleanup();
    renderRow({ shown: ['title', 'artist', 'actions'] });
    expect(screen.getByText('Record')).toBeTruthy();
    expect(screen.queryByText('Singer · Record')).toBeNull();
  });

  it('marks the current row with aria-current and keeps track index visible', () => {
    const { row } = renderRow({ isCurrent: true });
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(within(row).getAllByRole('cell')[1].textContent).toContain('5');
    cleanup();
    expect(renderRow().row.hasAttribute('aria-current')).toBe(false);
  });

  it('plays the track on a row click', () => {
    const { row, actions } = renderRow();
    fireEvent.click(row);
    expect(actions.play).toHaveBeenCalledWith(expect.objectContaining({ track, index: 4, album }));
  });

  it('selects instead of playing on Ctrl or Shift and a click, or with the box', () => {
    const { row, actions } = renderRow();
    const song = expect.objectContaining({ track });
    fireEvent.click(row, { ctrlKey: true });
    expect(actions.toggleSelected).toHaveBeenLastCalledWith(song, false);
    fireEvent.click(row, { shiftKey: true });
    expect(actions.toggleSelected).toHaveBeenLastCalledWith(song, true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Song' }));
    expect(actions.toggleSelected).toHaveBeenCalledTimes(3);
    expect(actions.play).not.toHaveBeenCalled();
  });

  it('runs row actions without playing the row', () => {
    const { actions } = renderRow();
    fireEvent.click(screen.getByRole('button', { name: loc.library.addToQueue }));
    expect(actions.addToQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: loc.library.addToFavorites }));
    expect(actions.toggleFavorite).toHaveBeenCalledWith(7, expect.anything());
    expect(actions.play).not.toHaveBeenCalled();
  });

  it('opens the stats from the plays cell', () => {
    const { actions } = renderRow();
    fireEvent.click(screen.getByTitle(loc.player.trackStats));
    expect(actions.openStats).toHaveBeenCalledWith(track);
    expect(actions.play).not.toHaveBeenCalled();
  });

  it('opens the containing folder from the path cell', () => {
    const { actions } = renderRow({ shown: ['title', 'path', 'actions'] });
    fireEvent.click(screen.getByText('/music/a/song.flac'));
    expect(actions.openFolder).toHaveBeenCalledWith('/music/a/song.flac', expect.anything());
    expect(actions.play).not.toHaveBeenCalled();
  });

  it('shows a dash for missing values', () => {
    const { row } = renderRow({ track: { ...track, genre: null, bpm: null }, shown: ['title', 'genre', 'bpm', 'actions'] });
    const cells = within(row).getAllByRole('cell');
    expect(cells[2].textContent).toContain('—');
    expect(cells[3].textContent).toContain('—');
  });

  it('exposes full quality details via title tooltip', () => {
    renderRow({ shown: ['title', 'quality', 'actions'], compact: true });
    expect(screen.getByTitle('FLAC')).toBeTruthy();
    expect(screen.getByTitle('44.1 kHz / 16-bit')).toBeTruthy();
  });
});
