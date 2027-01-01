import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SearchableSelect } from './SearchableSelect';

const OPTIONS = ['Default', 'DejaVu Sans', 'Noto Sans', 'Noto Serif'].map((name) => ({ value: name, label: name }));

function setup() {
  const onChange = vi.fn();
  render(
    <SearchableSelect
      className="w-full"
      aria-label="Font"
      searchLabel="Search fonts"
      emptyText="No fonts match"
      value="Default"
      options={OPTIONS}
      onChange={onChange}
    />,
  );
  fireEvent.click(screen.getByRole('combobox', { name: 'Font' }));
  return { onChange, search: screen.getByRole<HTMLInputElement>('textbox', { name: 'Search fonts' }) };
}

const names = () => screen.queryAllByRole('option').map((option) => option.textContent);
const option = (name: string) => screen.getByRole('option', { name });

afterEach(cleanup);

describe('SearchableSelect', () => {
  it('focuses the search field and filters ignoring case', () => {
    const { search } = setup();
    expect(document.activeElement).toBe(search);

    fireEvent.change(search, { target: { value: 'noto' } });
    expect(names()).toEqual(['Noto Sans', 'Noto Serif']);

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(names()).toEqual([]);
    expect(screen.getByText('No fonts match')).toBeTruthy();
  });

  it('moves between the field and the list with the arrow keys', () => {
    const { search } = setup();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(option('Default'));
    fireEvent.keyDown(option('Default'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(search);
  });

  it('picks the first match with Enter and closes', () => {
    const { onChange, search } = setup();
    fireEvent.change(search, { target: { value: 'serif' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('Noto Serif');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes with Escape', () => {
    const { search } = setup();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps typed keys away from window hotkeys', () => {
    const hotkeys = vi.fn();
    window.addEventListener('keydown', hotkeys);
    const { search } = setup();
    fireEvent.keyDown(search, { key: ' ' });
    fireEvent.keyDown(option('Noto Sans'), { key: ' ' });
    expect(hotkeys).not.toHaveBeenCalled();
    window.removeEventListener('keydown', hotkeys);
  });
});
