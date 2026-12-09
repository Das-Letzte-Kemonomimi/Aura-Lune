import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { ColumnResizeHandle, type ColumnResizeHandleProps } from './ColumnResizeHandle';
import type { LibraryColumnId } from './libraryColumnsModel';

const shown: LibraryColumnId[] = ['index', 'title', 'artist', 'duration', 'actions'];

let frames: FrameRequestCallback[] = [];
const runFrames = () => {
  const pending = frames;
  frames = [];
  pending.forEach((cb) => cb(0));
};

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  // jsdom has no pointer capture.
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderHandle(props: Partial<ColumnResizeHandleProps> = {}) {
  const tableRef = createRef<HTMLDivElement>();
  const onCommit = vi.fn();
  const onSort = vi.fn();
  render(
    <div ref={tableRef}>
      <div role="columnheader" onClick={onSort}>
        <ColumnResizeHandle
          id="artist"
          label="Resize column: Artist"
          edge="start"
          shown={shown}
          widths={{}}
          available={2000}
          tableRef={tableRef}
          onCommit={onCommit}
          {...props}
        />
      </div>
    </div>,
  );
  return { handle: screen.getByRole('separator'), table: tableRef.current as HTMLDivElement, onCommit, onSort };
}

describe('ColumnResizeHandle', () => {
  it('describes the column width to assistive tech', () => {
    const { handle } = renderHandle({ widths: { artist: 210 } });
    expect(handle.getAttribute('aria-valuenow')).toBe('210');
    expect(handle.getAttribute('aria-valuemin')).toBe('90');
    expect(handle.getAttribute('aria-valuemax')).toBe('400');
  });

  it('updates the grid variable during a drag and commits once on release', () => {
    const { handle, table, onCommit } = renderHandle();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
    expect(table.hasAttribute('data-resizing')).toBe(true);

    // Artist sits right of Title: dragging its left edge 40px left widens it by 40px.
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 470 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 460 });
    expect(frames).toHaveLength(1);
    runFrames();
    expect(table.style.getPropertyValue('--lib-cols')).toBe('48px minmax(200px,1fr) 220px 72px 144px');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 460 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith({ artist: 220 });
    expect(table.hasAttribute('data-resizing')).toBe(false);
  });

  it('clamps the dragged width to the column limit', () => {
    const { handle, onCommit } = renderHandle();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 0 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 0 });
    expect(onCommit).toHaveBeenCalledWith({ artist: 400 });
  });

  it('grows a column left of Title with the pointer', () => {
    const { handle, onCommit } = renderHandle({ id: 'index', edge: 'end' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 110 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 110 });
    expect(onCommit).toHaveBeenCalledWith({ index: 58 });
  });

  it('writes a custom grid variable and keeps the leading track while dragging', () => {
    const { handle, table, onCommit } = renderHandle({ cssVar: '--q-cols', leadingTrack: '64px ' });
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 460 });
    runFrames();
    expect(table.style.getPropertyValue('--q-cols')).toBe('64px 48px minmax(200px,1fr) 220px 72px 144px');
    expect(table.style.getPropertyValue('--lib-cols')).toBe('');

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 460 });
    expect(onCommit).toHaveBeenCalledWith({ artist: 220 });
  });

  it('does not commit a press without movement', () => {
    const { handle, onCommit } = renderHandle();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 500 });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('does not sort when the drag ends with a click', () => {
    const { handle, onSort } = renderHandle();
    fireEvent.pointerDown(handle, { pointerId: 1, button: 0, clientX: 500 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 480 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 480 });
    fireEvent.click(handle);
    expect(onSort).not.toHaveBeenCalled();
  });

  it('resets the column to its default width on double-click', () => {
    const { handle, onCommit, onSort } = renderHandle({ widths: { artist: 300, year: 80 } });
    fireEvent.doubleClick(handle);
    expect(onCommit).toHaveBeenCalledWith({ year: 80 });
    expect(onSort).not.toHaveBeenCalled();
  });

  it('moves the boundary with the arrow keys and jumps to the limits with Home and End', () => {
    const { handle, onCommit } = renderHandle();
    // Right of Title: moving the boundary left widens the column.
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith({ artist: 188 });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(onCommit).toHaveBeenLastCalledWith({ artist: 148 });
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(onCommit).toHaveBeenLastCalledWith({ artist: 90 });
    fireEvent.keyDown(handle, { key: 'End' });
    expect(onCommit).toHaveBeenLastCalledWith({ artist: 400 });
    fireEvent.keyDown(handle, { key: 'a' });
    expect(onCommit).toHaveBeenCalledTimes(4);
  });
});
