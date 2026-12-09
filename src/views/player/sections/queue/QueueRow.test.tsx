import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueueRow, type QueueRowProps } from './QueueRow';
import { QUEUE_LIBRARY_ACTIONS, type QueueCellEnv } from './queueColumnCells';
import { createLibraryCellEnv } from '../../../library/sections/libraryColumnCells';
import { getTranslations } from '../../../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<QueueRowProps> = {}) {
  const actions = { playNext: vi.fn(), remove: vi.fn(), openFolder: vi.fn(), openMenu: vi.fn() };
  const env: QueueCellEnv = {
    loc,
    actions,
    library: createLibraryCellEnv(loc, QUEUE_LIBRARY_ACTIONS, (ms) => `${ms}`, 0),
  };
  const handlers = { onRowClick: vi.fn(), onToggleSelect: vi.fn(), onDragPointerDown: vi.fn() };
  const props: QueueRowProps = {
    id: 'q-1',
    displayIdx: 2,
    originalIdx: 4,
    trackNumber: 5,
    title: 'Alpha Song',
    artist: 'Artist A',
    album: 'Album 1',
    uri: 'file:///music/a.flac',
    cover: null,
    format: 'FLAC',
    sampleRate: 44100,
    bitDepth: 16,
    formattedDuration: '3:00',
    track: undefined,
    albumRecord: undefined,
    isCurrent: false,
    isPlayed: false,
    isSelected: false,
    isFocused: false,
    isBeingDragged: false,
    hasAnySelection: false,
    canDrag: true,
    compact: false,
    showCovers: true,
    shown: ['index', 'title', 'artist', 'duration', 'actions'],
    env,
    topPx: 120,
    rowHeightPx: 56,
    ...handlers,
    ...overrides,
  };
  return { props, actions, handlers };
}

describe('QueueRow', () => {
  it('renders the shown columns in order', () => {
    const { props } = makeProps();
    render(<QueueRow {...props} />);
    const row = screen.getByRole('option');
    expect(row.textContent).toContain('5');
    expect(row.textContent).toContain('Alpha Song');
    expect(row.textContent).toContain('Artist A');
    expect(row.textContent).toContain('3:00');
    // Album has no column here, so it moves under the title.
    expect(row.textContent).toContain('Album 1');
  });

  it('highlights the current row like a library row', () => {
    const { props } = makeProps({ isCurrent: true });
    render(<QueueRow {...props} />);
    const row = screen.getByRole('option');
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.className).toContain('border-accent-pink/60');
  });

  it('marks a selected row and dims a played one', () => {
    const { props } = makeProps({ isSelected: true });
    const { rerender } = render(<QueueRow {...props} />);
    expect(screen.getByRole('option').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('option').className).toContain('border-accent-purple/60');

    rerender(<QueueRow {...props} isSelected={false} isPlayed />);
    expect(screen.getByRole('option').className).toContain('opacity-70');
  });

  it('plays on row click but not when the selection checkbox is clicked', () => {
    const { props, handlers } = makeProps();
    render(<QueueRow {...props} />);

    fireEvent.click(screen.getByRole('checkbox', { name: loc.queue.selectTrack }));
    expect(handlers.onToggleSelect).toHaveBeenCalledWith(4, 2, 'q-1', expect.anything());
    expect(handlers.onRowClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('option'));
    expect(handlers.onRowClick).toHaveBeenCalledWith(4, 2, 'q-1', expect.anything());
  });

  it('opens the row menu at the pointer on right-click', () => {
    const { props, actions } = makeProps();
    render(<QueueRow {...props} />);
    fireEvent.contextMenu(screen.getByRole('option'), { clientX: 30, clientY: 40 });
    expect(actions.openMenu).toHaveBeenCalledWith(
      4,
      'q-1',
      { top: 40, bottom: 40, left: 30, right: 30 },
      expect.anything(),
    );
  });

  it('shows the drag grip only when dragging is allowed and starts a drag from it', () => {
    const { props, handlers } = makeProps();
    const { rerender } = render(<QueueRow {...props} />);
    fireEvent.pointerDown(screen.getByTitle(loc.queue.dragHandle));
    expect(handlers.onDragPointerDown).toHaveBeenCalledWith(2, 'q-1', expect.anything());

    rerender(<QueueRow {...props} canDrag={false} />);
    expect(screen.queryByTitle(loc.queue.dragHandle)).toBeNull();
  });

  it('positions itself from the virtual scroll offsets and the shared grid variable', () => {
    const { props } = makeProps();
    render(<QueueRow {...props} />);
    const row = screen.getByRole('option');
    expect(row.style.height).toBe('56px');
    expect(row.style.transform).toBe('translate3d(0px, 120px, 0px)');
    expect(row.className).toContain('var(--q-cols)');
  });
});
