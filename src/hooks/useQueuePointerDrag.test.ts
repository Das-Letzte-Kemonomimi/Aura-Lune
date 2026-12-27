// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, renderHook } from '@testing-library/react';
import type React from 'react';
import type { QueueItem } from '../types/queue';
import { useQueuePointerDrag } from './useQueuePointerDrag';

const ROW = 10;
const rows = (...ids: string[]): QueueItem[] =>
  ids.map((id) => ({ id, track_id: null, uri: 'file:///same.flac', title: 'Same', artist: '', album: null, duration_ms: 1 }));

function setup(items: QueueItem[], selected: string[] = []) {
  const container = document.createElement('div');
  const onMoveSingle = vi.fn();
  const onMoveBatch = vi.fn();
  const selectedIds = new Set(selected);
  const hook = renderHook(
    (list: QueueItem[]) =>
      useQueuePointerDrag({
        enabled: true,
        containerRef: { current: container },
        rowStride: ROW,
        items: list,
        displayIndices: null,
        selectedIds,
        onMoveSingle,
        onMoveBatch,
      }),
    { initialProps: items },
  );
  const press = (displayIdx: number, id: string) =>
    act(() =>
      hook.result.current.handlePointerDown(displayIdx, id, {
        button: 0,
        pointerId: 1,
        clientX: 0,
        clientY: displayIdx * ROW,
        preventDefault: () => {},
        stopPropagation: () => {},
      } as unknown as React.PointerEvent),
    );
  const moveToSlot = (slot: number) => fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: slot * ROW });
  const drop = () => fireEvent.pointerUp(window, { pointerId: 1 });
  return { ...hook, onMoveSingle, onMoveBatch, press, moveToSlot, drop };
}

describe('useQueuePointerDrag', () => {
  it('moves the picked-up row when the rows shift during the drag', () => {
    const drag = setup(rows('a', 'b', 'c', 'd'));
    drag.press(1, 'b');
    drag.moveToSlot(3);
    drag.rerender(rows('b', 'c', 'd'));
    drag.drop();
    expect(drag.onMoveSingle).toHaveBeenCalledWith(0, 2);
  });

  it('moves the picked-up rows of a selection when the rows shift', () => {
    const drag = setup(rows('a', 'b', 'c', 'd'), ['b', 'c']);
    drag.press(1, 'b');
    drag.moveToSlot(4);
    drag.rerender(rows('b', 'c', 'd'));
    drag.drop();
    expect(drag.onMoveBatch).toHaveBeenCalledWith([0, 1], 3);
  });

  it('drops the move when a dragged row is gone', () => {
    const single = setup(rows('a', 'b', 'c'));
    single.press(0, 'a');
    single.moveToSlot(3);
    single.rerender(rows('b', 'c'));
    single.drop();
    expect(single.onMoveSingle).not.toHaveBeenCalled();
    single.unmount();

    const batch = setup(rows('a', 'b', 'c'), ['a', 'b']);
    batch.press(0, 'a');
    batch.moveToSlot(3);
    batch.rerender(rows('b', 'c'));
    batch.drop();
    expect(batch.onMoveBatch).not.toHaveBeenCalled();
    expect(batch.onMoveSingle).not.toHaveBeenCalled();
  });
});
