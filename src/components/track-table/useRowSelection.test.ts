// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useRowSelection } from './useRowSelection';

interface Row {
  id: number;
  title: string;
  rating: number;
}

const keyOf = (r: Row) => r.id;

describe('useRowSelection', () => {
  const initialRows: Row[] = [
    { id: 1, title: 'One', rating: 0 },
    { id: 2, title: 'Two', rating: 0 },
    { id: 3, title: 'Three', rating: 0 },
    { id: 4, title: 'Four', rating: 0 },
  ];

  it('keeps the range anchor pinned across Shift toggles and resets it when resetKey changes', () => {
    const { result, rerender } = renderHook(
      ({ rows, resetKey }) => useRowSelection(rows, keyOf, resetKey),
      { initialProps: { rows: initialRows, resetKey: 'a' } },
    );

    act(() => result.current.toggle(2, false));
    expect([...result.current.selected.keys()]).toEqual([2]);

    // Shift+click row 4 selects 2..4 while keeping anchor at 2.
    act(() => result.current.toggle(4, true));
    expect([...result.current.selected.keys()].sort()).toEqual([2, 3, 4]);

    // Shift+click row 1 pivots around anchor 2 (adding 1..2).
    act(() => result.current.toggle(1, true));
    expect([...result.current.selected.keys()].sort()).toEqual([1, 2, 3, 4]);

    // Changing resetKey clears selection AND drops the old anchor so a Shift+click only selects row 3.
    rerender({ rows: initialRows, resetKey: 'b' });
    expect(result.current.selected.size).toBe(0);
    act(() => result.current.toggle(3, true));
    expect([...result.current.selected.keys()]).toEqual([3]);
  });

  it('re-hydrates chosen rows with latest row data after in-place edits', () => {
    const { result, rerender } = renderHook(
      ({ rows }) => useRowSelection(rows, keyOf, 'same'),
      { initialProps: { rows: initialRows } },
    );

    act(() => result.current.toggle(2, false));
    expect(result.current.chosen[0].rating).toBe(0);

    const updatedRows = initialRows.map((r) => (r.id === 2 ? { ...r, rating: 5 } : r));
    rerender({ rows: updatedRows });
    expect(result.current.chosen[0].rating).toBe(5);
  });
});
