import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LibraryTracksView, type LibraryTracksViewProps } from './LibraryTracksView';
import { getTranslations } from '../../../i18n';
import type { LibraryTrackPage, TrackRecord } from '../../../types/library';
import { useLibraryTableConfig } from '../../../hooks/useLibraryTableConfig';
import { fmt } from '../../../utils/fmt';

const loc = getTranslations('en');

const mk = (id: number, title: string): TrackRecord => ({
  id,
  path: `/music/${id}.flac`,
  title,
  artist: `Artist ${id}`,
  album_artist: null,
  album_id: null,
  disc_no: null,
  track_no: id,
  duration_ms: 180_000,
  format: 'FLAC',
  sample_rate: 44100,
  channels: 2,
  bit_depth: 16,
  file_size: 20_000_000,
  modified_time: 1_700_000_000,
});

const tracks = [mk(1, 'Alpha'), mk(2, 'Beta'), mk(3, 'Gamma')];

const pageOf = (rows: TrackRecord[], total: number): LibraryTrackPage => ({
  tracks: rows,
  total,
  library_total: total,
  library_duration_ms: 0,
  page: 1,
  page_size: 100,
  letter_offsets: [],
});

/** The view with the saved table settings, which `LibraryView` passes in. */
const TracksView = (props: Omit<LibraryTracksViewProps, 'table'>) => <LibraryTracksView {...props} table={useLibraryTableConfig()} />;

function renderView(props: Partial<LibraryTracksViewProps> = {}) {
  const handleSort = vi.fn();
  const handlePlayLibraryTrack = vi.fn();
  const base = {
    loc,
    albumById: new Map(),
    onHiddenByFitChange: vi.fn(),
    trackPage: pageOf(tracks, 3),
    trackPageNumber: 1,
    trackPageSize: 100,
    setTrackPageNumber: vi.fn(),
    sortField: 'default',
    sortOrder: 'asc',
    groupBy: 'none',
    libraryFilterKey: 'all',
    smartPlaylistFilter: 'all',
    librarySearch: '',
    activeTrackId: null,
    currentPlayingTrack: null,
    status: { state: 'Stopped' },
    handleSort,
    handlePlayLibraryTrack,
  } as unknown as LibraryTracksViewProps;
  const { container } = render(
    <main>
      <TracksView {...base} {...props} />
    </main>,
  );
  return { handleSort, handlePlayLibraryTrack, main: container.querySelector('main')! };
}

/** jsdom has no layout: gives the page a height, and moves the list up as the page scrolls. */
function stubLayout() {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(460);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const scrolled = this.getAttribute('role') === 'rowgroup' ? (this.closest('main')?.scrollTop ?? 0) : 0;
    return { top: -scrolled, height: 0 } as DOMRect;
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
}

function restoreLayout() {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
}

describe('LibraryTracksView', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('renders a header and one row per track with the default columns', () => {
    renderView();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(4);
    const headers = within(rows[0]).getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['', '#', loc.library.sortTitle, loc.library.sortArtist, loc.library.sortYear, loc.library.quality, loc.queue.duration, loc.library.playsCol, loc.library.rating, loc.library.colAdded, loc.library.actions]);
    expect(rows[1].textContent).toContain('Alpha');
  });

  it('sorts by the column field when a header is clicked', () => {
    const { handleSort } = renderView();
    fireEvent.click(screen.getByRole('button', { name: loc.library.quality }));
    expect(handleSort).toHaveBeenCalledWith('quality');
    fireEvent.click(screen.getByRole('button', { name: loc.library.sortArtist }));
    expect(handleSort).toHaveBeenCalledWith('artist');
  });

  it('reports the active sort with aria-sort', () => {
    renderView({ sortField: 'title', sortOrder: 'desc' });
    const headers = screen.getAllByRole('columnheader');
    expect(headers[2].getAttribute('aria-sort')).toBe('descending');
    expect(headers[3].getAttribute('aria-sort')).toBe('none');
    // Actions does not sort.
    expect(headers[headers.length - 1].hasAttribute('aria-sort')).toBe(false);
  });

  it('shows the columns chosen in the saved config', () => {
    localStorage.setItem('auralune_library_table', JSON.stringify({ visible: ['genre', 'bpm'] }));
    renderView();
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers).toEqual(['', loc.library.sortTitle, loc.library.colGenre, loc.library.colBpm, loc.library.actions]);
  });

  it('puts a resize handle on every column except Title and Actions', () => {
    renderView();
    const names = screen.getAllByRole('separator').map((s) => s.getAttribute('aria-label'));
    expect(names).toHaveLength(8);
    expect(names).toContain(`Resize column: ${loc.library.sortArtist}`);
    expect(names).not.toContain(`Resize column: ${loc.library.sortTitle}`);
  });

  describe('Go to playing track', () => {
    const many = Array.from({ length: 250 }, (_, i) => mk(i + 1, `Song ${i + 1}`));
    beforeEach(stubLayout);
    afterEach(restoreLayout);

    it('is not offered while nothing is playing', () => {
      renderView();
      expect(screen.queryByRole('button', { name: loc.library.goToPlaying })).toBeNull();
    });

    it('looks through the whole list for a track on another backend page', async () => {
      const setTrackPageNumber = vi.fn();
      const findListedTrack = vi.fn(async () => 229);
      renderView({ trackPage: pageOf(many.slice(0, 100), 250), trackPageSize: 100, activeTrackId: 230, setTrackPageNumber, findListedTrack });
      fireEvent.click(screen.getByRole('button', { name: loc.library.goToPlaying }));
      await waitFor(() => expect(setTrackPageNumber).toHaveBeenCalledWith(3));
      expect(findListedTrack).toHaveBeenCalledWith(230);
    });

    it('says so when the playing track is not in the backend list', async () => {
      const showMessage = vi.fn();
      renderView({ trackPage: pageOf(many.slice(0, 100), 250), trackPageSize: 100, activeTrackId: 999, showMessage, findListedTrack: vi.fn(async () => null) });
      fireEvent.click(screen.getByRole('button', { name: loc.library.goToPlaying }));
      await waitFor(() => expect(showMessage).toHaveBeenCalledWith(loc.library.playingNotInList));
    });

    it('is disabled when the playing track is not in the filtered list', () => {
      renderView({ activeTrackId: 999 });
      expect(screen.getByRole<HTMLButtonElement>('button', { name: loc.library.goToPlaying }).disabled).toBe(true);
    });
  });

  describe('selection', () => {
    const box = (title: string) => screen.getByRole('checkbox', { name: fmt(loc.library.selectRow, title) });

    it('offers actions for the selected songs and clears them', () => {
      const onQueueTracks = vi.fn();
      renderView({ onQueueTracks });
      fireEvent.click(box('Alpha'));
      fireEvent.click(box('Gamma'));
      const bar = within(screen.getByRole('toolbar', { name: '2 selected' }));
      fireEvent.click(bar.getByRole('button', { name: loc.library.addToQueue }));
      expect(onQueueTracks).toHaveBeenCalledWith([tracks[0], tracks[2]]);

      fireEvent.click(bar.getByRole('button', { name: loc.queue.clearSelection }));
      expect(screen.queryByRole('toolbar')).toBeNull();
    });

    it('takes a range with Shift and rates every song in it', () => {
      const handleSetTrackRating = vi.fn();
      renderView({ handleSetTrackRating });
      const rows = screen.getAllByRole('row');
      fireEvent.click(rows[1], { ctrlKey: true });
      fireEvent.click(rows[3], { shiftKey: true });
      const bar = within(screen.getByRole('toolbar', { name: '3 selected' }));
      fireEvent.click(bar.getByRole('button', { name: loc.library.rating }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Rating: 4/5' }));
      expect(handleSetTrackRating.mock.calls).toEqual([[1, 4], [2, 4], [3, 4]]);
    });

    it('selects, plays and moves with the keyboard', () => {
      const { handlePlayLibraryTrack } = renderView();
      const rows = screen.getAllByRole('row');
      rows[1].focus();
      fireEvent.keyDown(rows[1], { key: 'ArrowDown' });
      expect(document.activeElement).toBe(rows[2]);
      fireEvent.keyDown(rows[2], { key: ' ' });
      expect((box('Beta') as HTMLInputElement).checked).toBe(true);
      fireEvent.keyDown(rows[2], { key: 'Escape' });
      expect((box('Beta') as HTMLInputElement).checked).toBe(false);
      fireEvent.keyDown(rows[2], { key: 'Enter' });
      expect(handlePlayLibraryTrack).toHaveBeenCalledWith(tracks[1]);
    });
  });

  it('puts a heading over each group and plays the whole group', async () => {
    const group = [tracks[0], tracks[1]];
    const fetchListedTracks = vi.fn(async () => group);
    const { handlePlayLibraryTrack } = renderView({
      groupBy: 'artist',
      fetchListedTracks,
      trackPage: {
        ...pageOf(tracks, 3),
        groups: [
          { key: 'Band', track_count: 2, duration_ms: 360_000, page_rows: 2 },
          { key: '', track_count: 1, duration_ms: 180_000, page_rows: 1 },
        ],
      },
    });
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Band', loc.player.unknownArtist]);
    fireEvent.click(screen.getByRole('button', { name: `${loc.player.play}: Band` }));
    await waitFor(() => expect(handlePlayLibraryTrack).toHaveBeenCalledWith(tracks[0], group));
    expect(fetchListedTracks).toHaveBeenCalledWith({ group_key: 'Band' });
  });

  it('offers the letters only when the whole list is taller than they are', () => {
    const letters = () => screen.queryByRole('navigation', { name: loc.library.alphaJumpLabel });
    const page = (total: number): LibraryTrackPage => ({ ...pageOf(tracks, total), letter_offsets: [['A', 0]] });

    renderView({ trackPage: page(3) });
    expect(letters()).toBeNull();
    cleanup();
    // The last page of a long list is short, and the letters still lead to the other pages.
    renderView({ trackPage: { ...page(203), page: 3 }, trackPageNumber: 3 });
    expect(letters()).toBeTruthy();
  });

  it('moves a column with Alt and an arrow key', () => {
    renderView();
    fireEvent.keyDown(screen.getByRole('button', { name: loc.library.sortArtist }), { key: 'ArrowRight', altKey: true });
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.indexOf(loc.library.sortArtist)).toBeGreaterThan(headers.indexOf(loc.library.sortYear));
  });

  it('offers to clear the filters when nothing matches them', () => {
    const clearTrackFilters = vi.fn();
    const setSmartPlaylistFilter = vi.fn();
    renderView({ trackPage: { ...pageOf([], 0), library_total: 3 }, clearTrackFilters, setSmartPlaylistFilter });
    fireEvent.click(screen.getByRole('button', { name: loc.facetsFilter.clearFilters }));
    expect(clearTrackFilters).toHaveBeenCalled();
    expect(setSmartPlaylistFilter).toHaveBeenCalledWith('all');
  });

  it('plays a track when its row is clicked', () => {
    const { handlePlayLibraryTrack } = renderView();
    fireEvent.click(screen.getAllByRole('row')[2]);
    expect(handlePlayLibraryTrack).toHaveBeenCalledWith(tracks[1]);
  });

  describe('a page of 500 songs', () => {
    const LENGTH = 500;
    const ROW_STRIDE = 46;
    const many = Array.from({ length: LENGTH }, (_, i) => mk(i + 1, `Song ${i + 1}`));
    const fullPage = { ...pageOf(many, LENGTH), page_size: LENGTH };
    const songRows = () => screen.getAllByRole('row').filter((row) => row.dataset.row !== undefined);
    const position = (row: Element | null) => Number((row as HTMLElement | null)?.dataset.row);

    beforeEach(stubLayout);
    afterEach(restoreLayout);

    it('renders only the rows around the visible ones', () => {
      const { main } = renderView({ trackPage: fullPage, trackPageSize: LENGTH });
      expect(songRows().length).toBeLessThan(60);
      expect(screen.getByRole('table').getAttribute('aria-rowcount')).toBe(String(LENGTH + 1));

      main.scrollTop = 300 * ROW_STRIDE;
      fireEvent.scroll(main);
      const shown = songRows().map(position);
      expect(shown).toContain(300);
      expect(shown).not.toContain(0);
      expect(shown.length).toBeLessThan(60);
    });

    it('goes to the last song with End, and selects up to it with Shift', () => {
      const { main } = renderView({ trackPage: fullPage, trackPageSize: LENGTH });
      const first = songRows()[0];
      first.focus();
      fireEvent.keyDown(first, { key: 'End', shiftKey: true });
      fireEvent.scroll(main);
      expect(position(document.activeElement)).toBe(LENGTH - 1);
      expect(screen.getByRole('toolbar', { name: `${LENGTH} selected` })).toBeTruthy();
    });

    it('scrolls to the playing song', () => {
      const { main } = renderView({ trackPage: fullPage, trackPageSize: LENGTH, activeTrackId: 400 });
      expect(screen.queryByText('Song 400')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: loc.library.goToPlaying }));
      fireEvent.scroll(main);
      expect(screen.getByText('Song 400')).toBeTruthy();
    });

    it('keeps the heading of each group with its songs while scrolling', () => {
      const groups = Array.from({ length: 50 }, (_, i) => ({ key: `Band ${i + 1}`, track_count: 10, duration_ms: 0, page_rows: 10 }));
      const { main } = renderView({ groupBy: 'artist', trackPage: { ...fullPage, groups }, trackPageSize: LENGTH, activeTrackId: 295 });
      expect(songRows().length).toBeLessThan(60);

      fireEvent.click(screen.getByRole('button', { name: loc.library.goToPlaying }));
      fireEvent.scroll(main);
      expect(screen.getByText('Song 295')).toBeTruthy();
      expect(songRows().length).toBeLessThan(60);
      const heading = screen.getByRole('heading', { level: 3, name: 'Band 30' });
      const next = heading.closest('[role="row"]')?.nextElementSibling ?? null;
      expect(position(next)).toBe(290);
    });
  });
});
