import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ChordChart, type ChordChartProps } from './ChordChart';

afterEach(cleanup);

const cell = { bar: 1, idxs: [0], start_ms: 0, end_ms: 2000, chord: 'Am', quality: 'min', confidence: 0.9 };

// jsdom has no scrolling; the chart scrolls its active bar into view on mount.
Element.prototype.scrollTo = () => {};

function renderChart(overrides: Partial<ChordChartProps> = {}) {
  const props: ChordChartProps = {
    bars: [{ bar: 1, start_ms: 0, end_ms: 2000, cells: [cell] }],
    currentTimeMs: 0,
    displayChord: (c) => c,
    onSeek: vi.fn(),
    canEdit: true,
    editingCell: null,
    editValue: '',
    onEditValueChange: vi.fn(),
    onStartEdit: vi.fn(),
    onCommitEdit: vi.fn(),
    onCancelEdit: vi.fn(),
    barLabel: (n) => `Bar ${n}`,
    lowConfidenceLabel: (p) => `${p}%`,
    editLabel: 'Edit chord',
    saveLabel: 'Save',
    ...overrides,
  };
  render(<ChordChart {...props} />);
  return props;
}

describe('ChordChart keyboard', () => {
  it('seeks with Enter on a chord cell', () => {
    const { onSeek } = renderChart();
    fireEvent.keyDown(screen.getByText('Am').closest('[role="button"]')!, { key: 'Enter' });
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it('leaves Enter on the edit button to the button', () => {
    const { onSeek } = renderChart();
    // `fireEvent` returns false when a handler called `preventDefault`, which would block the click.
    const notPrevented = fireEvent.keyDown(screen.getByRole('button', { name: 'Edit chord' }), { key: 'Enter' });
    expect(notPrevented).toBe(true);
    expect(onSeek).not.toHaveBeenCalled();
  });
});
