import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueueRow, type QueueRowProps } from './QueueRow';
import { makeQueueEnv } from './testQueueEnv';
import { getTranslations } from '../../../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<QueueRowProps> = {}) {
  const { env, actions } = makeQueueEnv();
  const props: QueueRowProps = {
    item: {
      id: 'q-1',
      track_id: null,
      uri: 'file:///music/a.flac',
      title: 'Alpha Song',
      artist: 'Artist A',
      album: 'Album 1',
      duration_ms: 180_000,
    },
    displayIdx: 2,
    originalIdx: 4,
    trackNumber: 5,
    isCurrent: false,
    isPlayed: false,
    isSelected: false,
    isFocused: false,
    isBeingDragged: false,
    canDrag: true,
    compact: false,
    showCovers: true,
    shown: ['index', 'title', 'artist', 'duration', 'actions'],
    env,
    topPx: 120,
    rowHeightPx: 44,
    ...overrides,
  };
  const place = expect.objectContaining({ item: props.item, displayIdx: 2, originalIdx: 4 });
  return { props, actions, place };
}

describe('QueueRow', () => {
  it('marks the current and the selected row for assistive tech', () => {
    render(<QueueRow {...makeProps({ isCurrent: true, isSelected: true }).props} />);
    const row = screen.getByRole('option');
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.getAttribute('aria-selected')).toBe('true');
  });

  it('handles a row click but not a click of its selection checkbox', () => {
    const { props, actions, place } = makeProps();
    render(<QueueRow {...props} />);

    fireEvent.click(screen.getByRole('checkbox', { name: loc.queue.selectTrack }));
    expect(actions.toggleSelected).toHaveBeenCalledWith(place, false);
    expect(actions.click).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('option'));
    expect(actions.click).toHaveBeenCalledWith(place, expect.anything());
  });

  it('opens the row menu at the pointer on right-click', () => {
    const { props, actions, place } = makeProps();
    render(<QueueRow {...props} />);
    fireEvent.contextMenu(screen.getByRole('option'), { clientX: 30, clientY: 40 });
    expect(actions.openMenu).toHaveBeenCalledWith(
      place,
      expect.objectContaining({ top: 40, bottom: 40, left: 30, right: 30 }),
      false,
    );
  });

  it('shows the drag grip only when dragging is allowed and starts a drag from it', () => {
    const { props, actions, place } = makeProps();
    const { rerender } = render(<QueueRow {...props} />);
    fireEvent.pointerDown(screen.getByTitle(loc.queue.dragHandle));
    expect(actions.startDrag).toHaveBeenCalledWith(place, expect.anything());

    rerender(<QueueRow {...props} canDrag={false} />);
    expect(screen.queryByTitle(loc.queue.dragHandle)).toBeNull();
  });
});
