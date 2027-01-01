import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { ModalShell } from '../ui';
import { ChordChart } from './ChordChart';

afterEach(cleanup);

const t = getTranslations('en');
const cell = { bar: 1, idxs: [0], start_ms: 0, end_ms: 2000, chord: 'Am', quality: 'min', confidence: 0.9 };

// jsdom has no scrolling; the chart scrolls its active bar into view on mount.
Element.prototype.scrollTo = () => {};

function renderChart() {
  const handlers = { onSeek: vi.fn(), onRename: vi.fn(), onCloseDialog: vi.fn() };
  render(
    <ModalShell onClose={handlers.onCloseDialog}>
      <ChordChart
        t={t}
        bars={[{ bar: 1, start_ms: 0, end_ms: 2000, cells: [cell] }]}
        currentTimeMs={0}
        transposeBy={2}
        timeScale={1}
        onSeek={handlers.onSeek}
        onRename={handlers.onRename}
      />
    </ModalShell>,
  );
  return handlers;
}

const editChord = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: t.common.edit }));
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: name } });
  return field;
};

describe('ChordChart keyboard', () => {
  it('seeks with Enter on a chord cell', () => {
    const { onSeek } = renderChart();
    fireEvent.keyDown(screen.getByRole('button', { name: /^Bm/ }), { key: 'Enter' });
    expect(onSeek).toHaveBeenCalledWith(0);
  });

  it('leaves Enter on the edit button to the button', () => {
    const { onSeek } = renderChart();
    // `fireEvent` returns false when a handler called `preventDefault`, which would block the click.
    const notPrevented = fireEvent.keyDown(screen.getByRole('button', { name: t.common.edit }), { key: 'Enter' });
    expect(notPrevented).toBe(true);
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('renames the detected chord with Enter, and gives up with Escape without closing the dialog', () => {
    const { onRename, onCloseDialog } = renderChart();
    fireEvent.keyDown(editChord('C'), { key: 'Escape' });
    expect(onRename).not.toHaveBeenCalled();
    expect(onCloseDialog).not.toHaveBeenCalled();

    fireEvent.keyDown(editChord(' Am7 '), { key: 'Enter' });
    expect(onRename).toHaveBeenCalledWith(cell, 'Am7');
  });
});
