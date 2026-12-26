import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import type { ProviderStatus } from '../../../types/integrations';
import { SearchField } from './SearchField';

const copy = getTranslations('en').searchView;

function provider(id: string, auth: ProviderStatus['auth_status']): ProviderStatus {
  return {
    id,
    display_name: id,
    description: '',
    is_default: id === 'youtube',
    is_active: true,
    is_enabled: true,
    capabilities: {
      supports_guest: true,
      supports_sign_in: true,
      requires_account: false,
      supports_browse: true,
      supports_collections: true,
      supports_user_library: true,
      supports_seek: true,
      auth_kinds: ['guest'],
    },
    auth_status: auth,
    limitation: null,
  };
}

const YOUTUBE = provider('youtube', { kind: 'guest', label: 'guest' });

/** Holds the text of the field, as the search tab does. */
function Harness({
  source = YOUTUBE,
  onSubmit,
  onClear,
}: {
  source?: ProviderStatus;
  onSubmit: (query?: string) => void;
  onClear: () => void;
}) {
  const [value, setValue] = useState('');
  return (
    <>
      <button type="button">outside</button>
      <SearchField
        copy={copy}
        provider={source}
        disabled={false}
        value={value}
        onChange={setValue}
        onSubmit={(query) => {
          if (query !== undefined) setValue(query);
          onSubmit(query);
        }}
        onClear={() => {
          setValue('');
          onClear();
        }}
        canClear={value !== ''}
        isSearching={false}
      />
    </>
  );
}

function renderField(source?: ProviderStatus) {
  const onSubmit = vi.fn();
  const onClear = vi.fn();
  const view = render(<Harness source={source} onSubmit={onSubmit} onClear={onClear} />);
  const field = screen.getByRole<HTMLInputElement>('combobox', { name: copy.searchPlaceholder });
  const type = async (value: string) => {
    fireEvent.change(field, { target: { value } });
    await act(() => vi.advanceTimersByTimeAsync(250));
  };
  const rerender = (next: ProviderStatus) => view.rerender(<Harness source={next} onSubmit={onSubmit} onClear={onClear} />);
  return { field, type, onSubmit, onClear, rerender };
}

const list = () => screen.queryByRole('listbox', { name: copy.suggestionsLabel });
const options = () => screen.queryAllByRole('option').map((row) => row.textContent);
const marked = () => screen.queryByRole('option', { selected: true })?.textContent ?? null;
const remember = (...texts: string[]) => localStorage.setItem('auralune_recent_searches', JSON.stringify(texts));
const suggestRequests = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'search_suggest');

describe('SearchField', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockImplementation(async (cmd: string, args: { query: string }) =>
      cmd === 'search_suggest' ? [`${args.query} punk`, `${args.query} side`] : undefined,
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('opens the earlier searches on a click or an arrow key, not on focus alone', () => {
    remember('ado', 'daft punk');
    const { field } = renderField();

    expect(document.activeElement).toBe(field);
    expect(list()).toBeNull();
    expect(field.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(field);
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(field.getAttribute('aria-controls')).toBe(list()!.id);
    expect(screen.getByText(copy.recentSearches)).toBeTruthy();
    expect(screen.getAllByRole('img', { name: copy.recentSearch })).toHaveLength(2);
    expect(options()).toEqual(['ado', 'daft punk']);

    cleanup();
    const again = renderField();
    fireEvent.keyDown(again.field, { key: 'ArrowUp' });
    expect(marked()).toBe('daft punk');
  });

  it('lists matching earlier searches before the suggestions for what is typed', async () => {
    remember('daft club', 'ado');
    const { type } = renderField();

    await type('daft');

    expect(suggestRequests()).toEqual([['search_suggest', { providerId: 'youtube', query: 'daft' }]]);
    expect(options()).toEqual(['daft club', 'daft punk', 'daft side']);
    expect(screen.queryByText(copy.recentSearches)).toBeNull();
  });

  it('marks rows with the arrows, through the typed text at both ends, and searches the marked one', async () => {
    const { field, type, onSubmit } = renderField();
    await type('daft');
    const down = () => fireEvent.keyDown(field, { key: 'ArrowDown' });

    expect(marked()).toBeNull();
    down();
    expect(marked()).toBe('daft punk');
    expect(field.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { selected: true }).id);
    down();
    expect(marked()).toBe('daft side');
    down();
    expect(marked()).toBeNull();
    expect(field.hasAttribute('aria-activedescendant')).toBe(false);
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(marked()).toBe('daft side');
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('daft side');
    expect(field.value).toBe('daft side');
    expect(list()).toBeNull();
    // The picked text is searched, not completed again.
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(suggestRequests()).toHaveLength(1);
  });

  it('holds the list while a row is marked, so a late answer cannot take the row away', async () => {
    const answers: Record<string, string[]> = { da: ['dawid podsiadlo', 'daft punk'], daw: ['dawn fm', 'dawes'] };
    invokeMock.mockImplementation(async (cmd: string, args: { query: string }) =>
      cmd === 'search_suggest' ? answers[args.query] : undefined,
    );
    const { field, type, onSubmit } = renderField();
    await type('da');

    // Marked while the old list is still up, before the answer for the longer text.
    fireEvent.change(field, { target: { value: 'daw' } });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(options()).toEqual(['dawid podsiadlo', 'daft punk']);
    expect(marked()).toBe('dawid podsiadlo');

    // Back on the typed text, the new answer shows.
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(options()).toEqual(['dawn fm', 'dawes']);

    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('dawn fm');
  });

  it('drops the mark when the text changes, so Enter searches what was typed', async () => {
    const { field, type } = renderField();
    await type('daft');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(marked()).toBe('daft punk');

    fireEvent.change(field, { target: { value: 'daft p' } });

    expect(marked()).toBeNull();
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(true);
  });

  it('leaves Enter and the arrows to the field when no row is marked', async () => {
    const { field, type, onSubmit } = renderField();
    await type('daft');

    // `true`: not prevented, so the browser submits the form and Shift selects text.
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(field, { key: 'ArrowUp', shiftKey: true })).toBe(true);
    expect(marked()).toBeNull();
    fireEvent.submit(screen.getByRole('search'));

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(list()).toBeNull();
  });

  it('closes the list on the first Escape and clears the search on the second', async () => {
    const { field, type, onClear } = renderField();
    await type('daft');

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(list()).toBeNull();
    expect(onClear).not.toHaveBeenCalled();
    expect(field.value).toBe('daft');

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('leaves the keys to an input method while it composes', async () => {
    const hotkeys = vi.fn();
    window.addEventListener('keydown', hotkeys);
    const { field, type, onSubmit, onClear } = renderField();
    await type('だふと');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    const first = marked();
    hotkeys.mockClear();

    // Chromium marks the key; WebKit ends the composition first and leaves only key code 229.
    for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
      fireEvent.keyDown(field, { key: 'ArrowDown', ...composing });
      fireEvent.keyDown(field, { key: 'Enter', ...composing });
      fireEvent.keyDown(field, { key: 'Escape', ...composing });
    }

    expect(marked()).toBe(first);
    expect(list()).not.toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClear).not.toHaveBeenCalled();
    expect(hotkeys.mock.calls.map(([e]) => e.key)).not.toContain('Escape');
    window.removeEventListener('keydown', hotkeys);
  });

  it('searches a clicked row without taking focus from the field', async () => {
    const { field, type, onSubmit } = renderField();
    await type('daft');
    const row = screen.getByRole('option', { name: 'daft side' });

    // A prevented mousedown is what keeps the field focused.
    expect(fireEvent.mouseDown(row)).toBe(false);
    fireEvent.click(row);

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('daft side');
    expect(document.activeElement).toBe(field);
    expect(list()).toBeNull();
  });

  it('closes on a press outside, when focus moves away and when the source changes', () => {
    remember('ado');
    const { field, rerender } = renderField();
    const outside = screen.getByRole('button', { name: 'outside' });

    fireEvent.click(field);
    fireEvent.pointerDown(outside);
    expect(list()).toBeNull();

    fireEvent.click(field);
    fireEvent.blur(field, { relatedTarget: outside });
    expect(list()).toBeNull();

    fireEvent.click(field);
    // WebKit gives no target when a click lands on something it does not focus.
    fireEvent.blur(field, { relatedTarget: null });
    expect(list()).toBeNull();

    fireEvent.click(field);
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    rerender(provider('jellyfin', { kind: 'signed_in', account_label: 'demo' }));
    expect(list()).toBeNull();

    // The new source opens its own list, with nothing kept from the other one.
    fireEvent.click(field);
    expect(marked()).toBeNull();
  });

  it('closes when the search is cleared with its button', async () => {
    // Without this the emptied field has no rows, and the list would go away by itself.
    remember('ado');
    const { type, onClear } = renderField();
    await type('daft');

    fireEvent.click(screen.getByRole('button', { name: copy.clearSearch }));

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(list()).toBeNull();
  });

  it('forgets the earlier searches from their header', () => {
    remember('ado');
    const { field } = renderField();
    fireEvent.click(field);
    const clear = screen.getByRole('button', { name: copy.clearRecentSearches });
    act(() => clear.focus());

    fireEvent.click(clear);

    expect(list()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(localStorage.getItem('auralune_recent_searches')).toBe('[]');
  });

  it('sends nothing typed while suggestions are switched off, and still offers earlier searches', async () => {
    localStorage.setItem('auralune_search_suggestions', 'false');
    remember('daft club');
    const { field, type } = renderField();

    fireEvent.click(field);
    await type('daft');

    expect(suggestRequests()).toEqual([]);
    expect(options()).toEqual(['daft club']);
  });

  it('asks a signed-out source for nothing', async () => {
    const { type } = renderField(provider('navidrome', { kind: 'signed_out' }));

    await type('daft');

    expect(suggestRequests()).toEqual([]);
  });
});
