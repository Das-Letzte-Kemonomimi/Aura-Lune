// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { PlayerQueuePanel, type PlayerQueuePanelProps } from './PlayerQueuePanel';
import { getTranslations } from '../../../i18n';
import { buildQueueTrackLookup } from '../queueTrackMeta';
import { type PlaybackQueue } from '../../../types/queue';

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
    handleCycleLoopMode: vi.fn(),
    handleToggleShuffle: vi.fn(),
    handleToggleInfinityQueue: vi.fn(),
    infinityQueue: false,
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

  describe('scrolling to the playing track', () => {
    const scrollTo = vi.fn();
    const longQueue = (currentIndex: number | null): PlaybackQueue => ({
      items: Array.from({ length: 60 }, (_, i) => ({
        id: `q-${i}`,
        track_id: i,
        uri: `file:///music/${i}.flac`,
        title: `Song ${i}`,
        artist: 'Artist',
        album: 'Album',
        duration_ms: 180_000,
      })),
      current_index: currentIndex,
      loop_mode: 'None',
      shuffle: false,
      shuffle_order: [],
      shuffle_cursor: 0,
    });

    beforeEach(() => {
      scrollTo.mockClear();
      Element.prototype.scrollTo = scrollTo;
    });

    it('brings the playing track into view when the panel first shows it', () => {
      render(<PlayerQueuePanel {...makeProps({ queue: longQueue(40) })} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo.mock.calls[0][0].top).toBeGreaterThan(0);
    });

    it('does not scroll again when the playing track changes later', () => {
      const { rerender } = render(<PlayerQueuePanel {...makeProps({ queue: longQueue(40) })} />);
      rerender(<PlayerQueuePanel {...makeProps({ queue: longQueue(41) })} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });

    it('waits for a playing track, then scrolls once', () => {
      const { rerender } = render(<PlayerQueuePanel {...makeProps({ queue: longQueue(null) })} />);
      expect(scrollTo).not.toHaveBeenCalled();
      rerender(<PlayerQueuePanel {...makeProps({ queue: longQueue(30) })} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });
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

  it('selects a range as shown: Shift and a click replaces the selection, a checkbox adds to it', () => {
    render(<PlayerQueuePanel {...makeProps()} />);
    const rows = () => screen.getAllByRole('option');
    const boxes = () => screen.getAllByRole('checkbox', { name: getTranslations('en').queue.selectTrack });
    const selected = () => rows().map((row) => row.getAttribute('aria-selected') === 'true');

    fireEvent.click(rows()[0], { ctrlKey: true });
    fireEvent.click(rows()[1], { ctrlKey: true });
    fireEvent.click(rows()[2], { shiftKey: true });
    expect(selected()).toEqual([false, true, true]);

    fireEvent.click(rows()[0], { ctrlKey: true });
    fireEvent.click(boxes()[1], { shiftKey: true });
    expect(selected()).toEqual([true, true, true]);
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

    const bulkBar = within(screen.getByRole('toolbar', { name: '2 selected' }));
    fireEvent.click(bulkBar.getByRole('button', { name: props.loc.queue.playNext }));
    expect(handleMoveQueueItems).toHaveBeenCalledWith([1, 2], 1);

    fireEvent.click(bulkBar.getByRole('button', { name: props.loc.queue.remove }));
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

  it('can remove played songs of a shuffled queue whose first row is playing', () => {
    const { queue } = makeProps();
    const shuffle_order = [...queue.items.keys()].reverse();
    const props = makeProps({
      queue: { ...queue, current_index: 0, shuffle: true, shuffle_order, shuffle_cursor: shuffle_order.length - 1 },
    });
    render(<PlayerQueuePanel {...props} />);

    fireEvent.click(screen.getByRole('button', { name: props.loc.queue.toolsMenu }));
    const removePlayed = screen.getByRole<HTMLButtonElement>('menuitem', { name: props.loc.queue.removePlayed });
    expect(removePlayed.disabled).toBe(false);
  });

  it('shows a Clear queue button in the header that clears in one click', () => {
    const handleClearQueue = vi.fn();
    const props = makeProps({ handleClearQueue });
    render(<PlayerQueuePanel {...props} />);

    // Reachable without opening the tools menu.
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: props.loc.queue.clear }));
    expect(handleClearQueue).toHaveBeenCalledTimes(1);
  });

  it('hides the Clear queue button when the queue is empty', () => {
    const props = makeProps({
      queue: { items: [], current_index: null, loop_mode: 'None', shuffle: false, shuffle_order: [], shuffle_cursor: 0 },
    });
    render(<PlayerQueuePanel {...props} />);
    expect(screen.queryByRole('button', { name: props.loc.queue.clear })).toBeNull();
  });

  it('still offers Clear queue in the tools menu', () => {
    const handleClearQueue = vi.fn();
    const props = makeProps({ handleClearQueue });
    render(<PlayerQueuePanel {...props} />);

    fireEvent.click(screen.getByRole('button', { name: props.loc.queue.toolsMenu }));
    fireEvent.click(screen.getByRole('menuitem', { name: props.loc.queue.clear }));
    expect(handleClearQueue).toHaveBeenCalledTimes(1);
  });

  it('labels the default columns like the library table and hides the others', () => {
    const props = makeProps();
    render(<PlayerQueuePanel {...props} />);
    expect(screen.getByText('#')).toBeTruthy();
    expect(screen.getByText(props.loc.library.sortTitle)).toBeTruthy();
    expect(screen.getByText(props.loc.library.sortArtist)).toBeTruthy();
    expect(screen.getByText(props.loc.library.colAlbum)).toBeTruthy();
    expect(screen.queryByText(props.loc.library.colPath)).toBeNull();
  });

  it('carries over the column choices saved by the old queue settings', () => {
    localStorage.setItem('auralune_queue_columns_v1', JSON.stringify({ showPath: true, showAlbum: false }));
    const props = makeProps();
    render(<PlayerQueuePanel {...props} />);
    expect(screen.getByText(props.loc.library.colPath)).toBeTruthy();
    expect(screen.queryByText(props.loc.library.colAlbum)).toBeNull();
  });

  it('saves the columns chosen in the column picker', () => {
    const props = makeProps();
    render(<PlayerQueuePanel {...props} />);

    fireEvent.click(screen.getByRole('button', { name: new RegExp(props.loc.library.columns) }));
    fireEvent.click(screen.getByRole('checkbox', { name: props.loc.library.colGenre }));
    expect(JSON.parse(localStorage.getItem('auralune_queue_table') ?? '{}').visible).toContain('genre');
    // Plays and Rating are interactive library cells the queue does not offer.
    expect(screen.queryByRole('checkbox', { name: props.loc.library.rating })).toBeNull();
  });

  it('resizes a column from its header handle and saves the width', () => {
    const props = makeProps();
    render(<PlayerQueuePanel {...props} />);

    const handle = screen.getByRole('separator', { name: new RegExp(props.loc.library.sortArtist) });
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(JSON.parse(localStorage.getItem('auralune_queue_table') ?? '{}').widths).toEqual({ artist: 188 });
  });

  describe('keyboard', () => {
    const row = (title: string) => screen.getByText(title).closest<HTMLElement>('[role="option"]')!;

    it('leaves keys pressed on a button to that button', () => {
      const props = makeProps();
      render(<PlayerQueuePanel {...props} />);
      fireEvent.click(row('Beta Song'));
      vi.mocked(props.handlePlayQueueIndex).mockClear();

      const buttons = [
        screen.getByRole('button', { name: props.loc.queue.clear }),
        within(row('Gamma Song')).getByRole('button', { name: props.loc.queue.playNext }),
      ];
      for (const button of buttons) {
        for (const key of ['Enter', 'Delete', 'Backspace', 'ArrowDown']) {
          // fireEvent returns false when the key's own action was prevented.
          expect(fireEvent.keyDown(button, { key })).toBe(true);
        }
      }
      expect(props.handlePlayQueueIndex).not.toHaveBeenCalled();
      expect(props.handleRemoveFromQueue).not.toHaveBeenCalled();
    });

    it('does not remove a row with Delete inside the row menu', () => {
      const props = makeProps();
      const { container } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(row('Beta Song'));
      fireEvent.click(container.querySelector('[data-queue-menu-trigger="q-3"]')!);
      fireEvent.keyDown(screen.getByRole('menuitem', { name: props.loc.queue.moveUp }), { key: 'Delete' });
      expect(props.handleRemoveFromQueue).not.toHaveBeenCalled();
    });

    it('plays and removes the focused row, and jumps to the playing song from a button', () => {
      const props = makeProps();
      render(<PlayerQueuePanel {...props} />);
      fireEvent.click(row('Beta Song'));
      vi.mocked(props.handlePlayQueueIndex).mockClear();

      fireEvent.keyDown(row('Beta Song'), { key: 'Enter' });
      expect(props.handlePlayQueueIndex).toHaveBeenCalledWith(1, props.queue.items[1]);
      fireEvent.keyDown(row('Beta Song'), { key: 'Delete' });
      expect(props.handleRemoveFromQueue).toHaveBeenCalledWith('q-2');

      fireEvent.keyDown(screen.getByRole('button', { name: props.loc.queue.clear }), { key: 'j' });
      fireEvent.keyDown(row('Alpha Song'), { key: 'Delete' });
      expect(props.handleRemoveFromQueue).toHaveBeenLastCalledWith('q-1');
    });

    it('moves the focus from a button in the list to the playing song on J', () => {
      const props = makeProps();
      render(<PlayerQueuePanel {...props} />);
      const button = within(row('Beta Song')).getAllByRole('button')[0];
      button.focus();
      expect(document.activeElement).toBe(button);

      fireEvent.keyDown(button, { key: 'j' });

      expect(document.activeElement).toBe(row('Alpha Song'));
    });

    it('keeps the focus on the clicked song when the queue advances', () => {
      const props = makeProps();
      const { rerender } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(screen.getByRole('tab', { name: props.loc.queue.viewUpNext }));
      fireEvent.click(row('Beta Song'));

      rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, current_index: 1 }} />);
      fireEvent.keyDown(row('Beta Song'), { key: 'Delete' });
      expect(props.handleRemoveFromQueue).toHaveBeenCalledWith('q-2');
    });

    it('leaves the browser focus on a button in the list when the queue advances', () => {
      const props = makeProps();
      const { rerender } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(screen.getByRole('tab', { name: props.loc.queue.viewUpNext }));
      fireEvent.click(row('Beta Song'));
      const button = within(row('Gamma Song')).getByRole('button', { name: props.loc.queue.playNext });
      button.focus();

      rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, current_index: 1 }} />);
      expect(document.activeElement).toBe(button);
    });

    it('starts a range from the song selected first after the queue advances', () => {
      const base = makeProps();
      const items = [...base.queue.items, { ...base.queue.items[0], id: 'q-4', title: 'Delta Song' }];
      const props = makeProps({ queue: { ...base.queue, items } });
      const { rerender } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(screen.getByRole('tab', { name: props.loc.queue.viewUpNext }));
      fireEvent.click(row('Beta Song'), { ctrlKey: true });

      rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, current_index: 1 }} />);
      fireEvent.click(row('Gamma Song'), { shiftKey: true });
      const selected = screen.getAllByRole('option', { selected: true }).map((el) => el.getAttribute('data-queue-row-idx'));
      expect(selected).toEqual(['0', '1']);
    });

    it('walks down the list when Delete is pressed again and again', () => {
      const props = makeProps();
      const { rerender } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(row('Alpha Song'));
      const list = () => screen.getByRole('listbox', { name: props.loc.queue.title });
      let items = props.queue.items;
      for (const id of ['q-1', 'q-2', 'q-3']) {
        fireEvent.keyDown(list(), { key: 'Delete' });
        expect(props.handleRemoveFromQueue).toHaveBeenLastCalledWith(id);
        items = items.filter((item) => item.id !== id);
        rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, items, current_index: null }} />);
      }
    });

    it('moves the same row on with repeated Alt+Down', () => {
      const props = makeProps();
      const { rerender } = render(<PlayerQueuePanel {...props} />);
      fireEvent.click(row('Alpha Song'));
      fireEvent.keyDown(row('Alpha Song'), { key: 'ArrowDown', altKey: true });
      expect(props.handleMoveQueueItem).toHaveBeenLastCalledWith(0, 1);
      const [a, b, c] = props.queue.items;
      rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, items: [b, a, c], current_index: 1 }} />);
      fireEvent.keyDown(row('Alpha Song'), { key: 'ArrowDown', altKey: true });
      expect(props.handleMoveQueueItem).toHaveBeenLastCalledWith(1, 2);
    });
  });

  describe('row menu under shuffle', () => {
    // Shown order: Gamma, Delta, Alpha, Beta (the second copy of Alpha's file is Delta).
    const shuffled = () => {
      const base = makeProps().queue;
      return makeProps({
        queue: {
          ...base,
          items: [...base.items, { ...base.items[0], id: 'q-4', title: 'Delta Song' }],
          current_index: 3,
          shuffle: true,
          shuffle_order: [2, 3, 0, 1],
          shuffle_cursor: 1,
        },
      });
    };
    const openMenu = (id: string) =>
      fireEvent.click(document.querySelector(`[data-queue-menu-trigger="${id}"]`)!);
    const item = (name: string) => screen.getByRole<HTMLButtonElement>('menuitem', { name });

    for (const view of ['queue', 'upNext'] as const) {
      it(`moves the row within the shown order (${view} view)`, () => {
        const props = shuffled();
        const { queue: t } = props.loc;
        render(<PlayerQueuePanel {...props} />);
        if (view === 'upNext') fireEvent.click(screen.getByRole('tab', { name: t.viewUpNext }));

        for (const [name, slot] of [
          [t.moveUp, 1],
          [t.moveDown, 4],
          [t.moveToTop, 0],
          [t.moveToBottom, 4],
        ] as const) {
          openMenu('q-1');
          fireEvent.click(item(name));
          expect(props.handleMoveShuffleItems).toHaveBeenLastCalledWith([2], slot);
        }
        expect(props.handleMoveQueueItem).not.toHaveBeenCalled();
      });
    }

    it('disables moves at the ends of the shown order, and Play next only for the next song', () => {
      const props = shuffled();
      const { queue: t } = props.loc;
      render(<PlayerQueuePanel {...props} />);
      const disabled = (id: string) => {
        openMenu(id);
        return [t.moveUp, t.moveDown, t.playNext].map((name) => item(name).disabled);
      };
      expect(disabled('q-3')).toEqual([true, false, false]);
      expect(disabled('q-4')).toEqual([false, false, true]);
      expect(disabled('q-1')).toEqual([false, false, true]);
      expect(disabled('q-2')).toEqual([false, true, false]);
    });
  });

  it('drags the picked-up song even when the queue advances during the drag', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerQueuePanel {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: props.loc.queue.viewUpNext }));
    fireEvent.pointerDown(screen.getAllByTitle(props.loc.queue.dragHandle)[1], { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 0, clientY: 5000 });
    rerender(<PlayerQueuePanel {...props} queue={{ ...props.queue, current_index: 1 }} />);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(props.handleMoveQueueItem).toHaveBeenCalledWith(1, 2);
  });
});
