import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LibraryColumnPicker, type LibraryColumnPickerProps } from './LibraryColumnPicker';
import { DEFAULT_LIBRARY_TABLE } from './libraryColumnsModel';
import { getTranslations } from '../../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function renderPicker(hiddenByFit: LibraryColumnPickerProps['hiddenByFit'] = []) {
  const table = {
    cfg: DEFAULT_LIBRARY_TABLE,
    toggle: vi.fn(),
    reset: vi.fn(),
    resetWidths: vi.fn(),
    setCompact: vi.fn(),
    setShowCovers: vi.fn(),
  };
  render(<LibraryColumnPicker loc={loc} table={table} hiddenByFit={hiddenByFit} />);
  fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.library.columns) }));
  return table;
}

describe('LibraryColumnPicker', () => {
  it('lists the optional columns with their state, but not title or actions', () => {
    renderPicker();
    expect((screen.getByRole('checkbox', { name: loc.library.colGenre }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('checkbox', { name: loc.library.sortArtist }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('checkbox', { name: loc.library.actions })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: loc.library.sortTitle })).toBeNull();
  });

  it('toggles a column', () => {
    const table = renderPicker();
    fireEvent.click(screen.getByRole('checkbox', { name: loc.library.colGenre }));
    expect(table.toggle).toHaveBeenCalledWith('genre');
  });

  it('changes the density options', () => {
    const table = renderPicker();
    fireEvent.click(screen.getByRole('checkbox', { name: loc.library.compactRows }));
    expect(table.setCompact).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('checkbox', { name: loc.library.showCovers }));
    expect(table.setShowCovers).toHaveBeenCalledWith(false);
  });

  it('resets widths and columns separately', () => {
    const table = renderPicker();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.library.resetWidths) }));
    expect(table.resetWidths).toHaveBeenCalledTimes(1);
    expect(table.reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.library.resetColumns) }));
    expect(table.reset).toHaveBeenCalledTimes(1);
  });

  it('names the columns the window is too narrow for', () => {
    renderPicker(['year', 'added']);
    expect(screen.getByRole('status').textContent).toContain(`${loc.library.sortYear}, ${loc.library.colAdded}`);
  });

  it('lists only the columns it is given', () => {
    const table = {
      cfg: DEFAULT_LIBRARY_TABLE,
      toggle: vi.fn(),
      reset: vi.fn(),
      resetWidths: vi.fn(),
      setCompact: vi.fn(),
      setShowCovers: vi.fn(),
    };
    render(<LibraryColumnPicker loc={loc} table={table} hiddenByFit={[]} columnIds={['index', 'title', 'artist', 'genre', 'actions']} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.library.columns) }));
    expect(screen.getByRole('checkbox', { name: loc.library.colGenre })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: loc.library.colBpm })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: loc.library.rating })).toBeNull();
  });
});
