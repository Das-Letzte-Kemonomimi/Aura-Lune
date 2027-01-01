import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SmartPlaylistsApi } from '../../../hooks/useSmartPlaylists';
import { getTranslations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { SmartPlaylistEditor } from './SmartPlaylistEditor';
import { newSmartDraft, type SmartDraft } from './smartPlaylistModel';

const loc = getTranslations('en');
const t = loc.smartPlaylists;

function renderEditor(initial: SmartDraft = newSmartDraft()) {
  const save = vi.fn().mockResolvedValue(true);
  const remove = vi.fn();
  const countMatches = vi.fn().mockResolvedValue(12);
  const Harness = () => {
    const [draft, setDraft] = useState<SmartDraft | null>(initial);
    const api = { setDraft, countMatches, save, remove, close: () => setDraft(null) } as unknown as SmartPlaylistsApi;
    return draft ? <SmartPlaylistEditor loc={loc} api={api} draft={draft} /> : null;
  };
  render(<Harness />);
  return { save, remove, countMatches };
}

describe('SmartPlaylistEditor', () => {
  afterEach(cleanup);

  it('previews the match count and saves the typed rules', async () => {
    const { save } = renderEditor();
    expect(screen.getByRole('button', { name: loc.playlists.savePlaylist })).toHaveProperty('disabled', true);

    fireEvent.change(screen.getByLabelText(t.name), { target: { value: 'Best' } });
    fireEvent.change(screen.getByLabelText(t.valueLabel), { target: { value: '5' } });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('12 tracks match'));

    fireEvent.click(screen.getByRole('button', { name: loc.playlists.savePlaylist }));
    expect(save).toHaveBeenCalledWith(null, 'Best', {
      match_mode: 'all',
      rules: [{ field: 'rating', op: 'at_least', value: 5 }],
      sort: null,
      limit: null,
    });
  });

  it('cannot save while a rule is incomplete', () => {
    renderEditor({ ...newSmartDraft(), name: 'Best' });
    fireEvent.change(screen.getByLabelText(t.valueLabel), { target: { value: '' } });
    expect(screen.getByRole('status').textContent).toBe(t.incomplete);
    expect(screen.getByRole('button', { name: loc.playlists.savePlaylist })).toHaveProperty('disabled', true);
  });

  it('adds and removes rules', () => {
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: t.addRule }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    for (const remove of screen.getAllByRole('button', { name: t.removeRule })) fireEvent.click(remove);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText(t.noRules)).toBeTruthy();
  });

  it('deletes a saved playlist only after confirming', () => {
    const { remove } = renderEditor({ ...newSmartDraft(), id: 4, name: 'Old' });
    fireEvent.click(screen.getByRole('button', { name: loc.playlists.delete }));
    expect(remove).not.toHaveBeenCalled();

    const confirm = screen.getByText(fmt(t.deleteConfirm, 'Old')).closest<HTMLElement>('[role="dialog"]')!;
    fireEvent.click(within(confirm).getByRole('button', { name: loc.playlists.delete }));
    expect(remove).toHaveBeenCalledWith(4, 'Old');
  });
});
