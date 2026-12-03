// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerQueuePanel, type PlayerQueuePanelProps } from './PlayerQueuePanel';
import { getTranslations } from '../../../i18n';
import { buildQueueTrackLookup } from '../queueTrackMeta';
import { DEFAULT_QUEUE_COLUMNS, type PlaybackQueue } from '../../../types/queue';

function makeProps(overrides: Partial<PlayerQueuePanelProps> = {}): PlayerQueuePanelProps {
  const loc = getTranslations('en');
  const queue: PlaybackQueue = {
    items: [
      { id: 'q-1', track_id: 1, uri: 'file:///music/a.flac', title: 'Alpha Song', artist: 'Artist A', album: 'Album 1', duration_ms: 180_000 },
      { id: 'q-2', track_id: 2, uri: 'file:///music/b.mp3', title: 'Beta Song', artist: 'Artist B', album: 'Album 2', duration_ms: 200_000 },
      { id: 'q-3', track_id: 3, uri: 'file:///music/c.flac', title: 'Gamma Song', artist: 'Artist C', album: 'Album 3', duration_ms: 240_000 },
    ],
    current_index: 0,
    loop_mode: 'None',
    shuffle: false,
    shuffle_order: [],
    shuffle_cursor: 0,
  };

  return {
    loc,
    queue,
    queueColumns: DEFAULT_QUEUE_COLUMNS,
    toggleQueueColumn: vi.fn(),
    resetQueueColumns: vi.fn(),
    handleCycleLoopMode: vi.fn(),
    handleToggleShuffle: vi.fn(),
    handleToggleInfinityQueue: vi.fn(),
    infinityQueue: false,
    handleToggleStopAfterCurrent: vi.fn(),
    stopAfterCurrent: false,
    isPlaybackPlaying: true,
    queueLookup: buildQueueTrackLookup([], []),
    handlePickFiles: vi.fn(),
    setIsSaveQueueModalOpen: vi.fn(),
    handleClearQueue: vi.fn(),
    setActiveTab: vi.fn(),
    handlePlayQueueIndex: vi.fn(),
    handleOpenCoverPicker: vi.fn(),
    handleUploadCustomCoverDirect: vi.fn(),
    handleOpenContainingFolder: vi.fn(),
    handleOpenAlbumInLibrary: vi.fn(),
    setStatsModalTrack: vi.fn(),
    setTrackToAddToPlaylist: vi.fn(),
    setShowPlaylistModal: vi.fn(),
    formatTime: (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`,
    handleMoveQueueItem: vi.fn(),
    handleMoveQueueItems: vi.fn(),
    handleMoveShuffleItems: vi.fn(),
    handleCleanupQueue: vi.fn(),
    handleRemoveFromQueue: vi.fn(),
    handleRemoveQueueItems: vi.fn(),
    ...overrides,
  };
}

describe('PlayerQueuePanel', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('renders empty state when queue has no items', () => {
    const props = makeProps({
      queue: { items: [], current_index: null, loop_mode: 'None', shuffle: false, shuffle_order: [], shuffle_cursor: 0 },
    });
    render(<PlayerQueuePanel {...props} />);
    expect(screen.getByText(props.loc.queue.empty)).toBeTruthy();
  });

  it('closes the row menu on a second click of its button and moves it between rows', () => {
    const props = makeProps();
    const { container } = render(<PlayerQueuePanel {...props} />);
    const more = (id: string) => container.querySelector(`[data-queue-menu-trigger="${id}"]`) as HTMLElement;
    const press = (id: string) => {
      fireEvent.pointerDown(more(id));
      fireEvent.click(more(id));
    };

    press('q-1');
    expect(screen.getByRole('menu', { name: 'Alpha Song' })).toBeTruthy();
    press('q-1');
    expect(screen.queryByRole('menu')).toBeNull();
    press('q-1');
    press('q-2');
    expect(screen.getByRole('menu', { name: 'Beta Song' })).toBeTruthy();
  });

  it('filters tracks locally and displays interpolated noMatch message when nothing matches', () => {
    const props = makeProps();
    render(<PlayerQueuePanel {...props} />);

    const search = screen.getByPlaceholderText(props.loc.queue.search);
    fireEvent.change(search, { target: { value: 'Beta' } });

    expect(screen.getByText('Beta Song')).toBeTruthy();
    expect(screen.queryByText('Alpha Song')).toBeNull();

    fireEvent.change(search, { target: { value: 'nonexistent-xyz' } });
    expect(screen.getByText('No tracks in queue matching "nonexistent-xyz".')).toBeTruthy();
  });

  it('projects effective shuffle order in both Queue Order and Up Next view modes', () => {
    const props = makeProps({
      isPlaybackPlaying: false,
      queue: {
        items: makeProps().queue.items,
        current_index: 2,
        loop_mode: 'None',
        shuffle: true,
        shuffle_order: [1, 2, 0],
        shuffle_cursor: 1,
      },
    });
    render(<PlayerQueuePanel {...props} />);

    // Default Queue Order view shows full shuffled queue starting from shuffle position 1
    let options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(options[0].textContent).toContain('Beta Song');
    expect(options[1].textContent).toContain('Gamma Song');
    expect(options[2].textContent).toContain('Alpha Song');
    // Track before shuffle_cursor is marked played (dimmed)
    expect(options[0].className).toContain('opacity-70');
    expect(options[1].getAttribute('aria-current')).toBe('true');

    // Switching to Up Next projects from current shuffle_cursor onward
    fireEvent.click(screen.getByRole('tab', { name: props.loc.queue.viewUpNext }));
    options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0].textContent).toContain('Gamma Song');
    expect(options[1].textContent).toContain('Alpha Song');
  });

  it('keeps drag handles visible and reorders shuffle_order when shuffle is active', () => {
    const handleMoveShuffleItems = vi.fn();
    const props = makeProps({
      handleMoveShuffleItems,
      queue: {
        items: makeProps().queue.items,
        current_index: 1,
        loop_mode: 'None',
        shuffle: true,
        shuffle_order: [1, 2, 0],
        shuffle_cursor: 0,
      },
    });
    render(<PlayerQueuePanel {...props} />);

    const handles = screen.getAllByTitle(props.loc.queue.dragHandle);
    expect(handles).toHaveLength(3);

    // Clicking Play Next on row 2 (shuffled pos 2 -> Alpha Song) moves shuffle position 2 right after cursor 0
    const playNextBtns = screen.getAllByRole('button', { name: props.loc.queue.playNext });
    fireEvent.click(playNextBtns[2]);
    expect(handleMoveShuffleItems).toHaveBeenCalledWith([2], 1);
  });

  it('supports multi-select and bulk remove / play next actions', () => {
    const handleRemoveQueueItems = vi.fn();
    const handleMoveQueueItems = vi.fn();
    const props = makeProps({ handleRemoveQueueItems, handleMoveQueueItems });
    render(<PlayerQueuePanel {...props} />);

    const checkboxes = screen.getAllByRole('checkbox', { name: props.loc.queue.selectTrack });
    fireEvent.click(checkboxes[1]);
    fireEvent.click(checkboxes[2]);

    expect(screen.getByText('2 selected')).toBeTruthy();

    const bulkBar = screen.getByRole('region', { name: '2 selected' });
    fireEvent.click(bulkBar.querySelector('button:nth-child(1)')!);
    expect(handleMoveQueueItems).toHaveBeenCalledWith([1, 2], 1);

    fireEvent.click(bulkBar.querySelector('button:nth-child(4)')!);
    expect(handleRemoveQueueItems).toHaveBeenCalledWith(['q-2', 'q-3']);
  });

  it('opens Queue Tools menu and dispatches cleanup action', () => {
    const handleCleanupQueue = vi.fn();
    const props = makeProps({
      queue: { ...makeProps().queue, current_index: 1 },
      handleCleanupQueue,
    });
    render(<PlayerQueuePanel {...props} />);

    fireEvent.click(screen.getByRole('button', { name: props.loc.queue.toolsMenu }));
    fireEvent.click(screen.getByRole('menuitem', { name: props.loc.queue.removePlayed }));
    expect(handleCleanupQueue).toHaveBeenCalledWith('RemovePlayed');
  });

  it('keeps QueueHeader single-line and non-wrapping when moving across queue items', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerQueuePanel {...props} />);

    const heading = screen.getByRole('heading', { level: 3 });
    expect(heading.className).not.toContain('flex-wrap');
    expect(heading.className).toContain('whitespace-nowrap');

    const headerRow = heading.closest('div.flex.items-center.justify-between') as HTMLElement;
    expect(headerRow.className).toContain('@4xl:flex-nowrap');

    // Moving to the last track drops the remaining summary pill without changing heading structure
    rerender(<PlayerQueuePanel {...makeProps({ queue: { ...props.queue, current_index: 2 } })} />);
    expect(screen.getByRole('heading', { level: 3 }).className).not.toContain('flex-wrap');
  });
});
