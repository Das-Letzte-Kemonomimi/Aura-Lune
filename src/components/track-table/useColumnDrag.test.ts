import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type React from 'react';
import { useColumnDrag } from './useColumnDrag';

const header = { closest: () => null, setPointerCapture: vi.fn() };
const pointer = (clientX: number, buttons: number) =>
  ({ button: 0, pointerId: 1, clientX, clientY: 0, buttons, currentTarget: header }) as unknown as React.PointerEvent<HTMLElement>;

describe('useColumnDrag', () => {
  const elementFromPoint = document.elementFromPoint;
  afterEach(() => {
    document.elementFromPoint = elementFromPoint;
  });

  it('does not start a drag from a press whose release it never saw', () => {
    document.elementFromPoint = () => null;
    const { result } = renderHook(() => useColumnDrag(vi.fn()));

    // Pressed on the header, released elsewhere before moving far enough to drag.
    act(() => result.current.handlers('artist').onPointerDown(pointer(100, 1)));
    // The mouse comes back over the header with no button held.
    act(() => result.current.handlers('artist').onPointerMove(pointer(140, 0)));

    expect(result.current.drag).toBeNull();
  });

  it('swallows the click that ends a drag, which the browser fires after the microtasks', async () => {
    document.elementFromPoint = () => null;
    const { result } = renderHook(() => useColumnDrag(vi.fn()));
    const click = () => ({ preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as React.MouseEvent;

    act(() => result.current.handlers('artist').onPointerDown(pointer(100, 1)));
    act(() => result.current.handlers('artist').onPointerMove(pointer(140, 1)));
    act(() => result.current.handlers('artist').onPointerUp());
    await Promise.resolve();
    const dragClick = click();
    result.current.handlers('artist').onClickCapture(dragClick);
    expect(dragClick.stopPropagation).toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve));
    const nextClick = click();
    result.current.handlers('artist').onClickCapture(nextClick);
    expect(nextClick.stopPropagation).not.toHaveBeenCalled();
  });
});
