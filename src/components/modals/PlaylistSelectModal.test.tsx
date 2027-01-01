import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import type { Playlist } from '../../types/playlist';
import { fmt } from '../../utils/fmt';
import { PlaylistSelectModal } from './PlaylistSelectModal';

const loc = getTranslations('en');

const playlist = (id: number, name: string) =>
  ({ id, name, description: '', track_count: 3, total_duration_ms: 1000 }) as Playlist;

function renderModal(playlists: Playlist[]) {
  const actions = { onSelectPlaylist: vi.fn(async () => true), onCreateAndAdd: vi.fn(async () => true), onClose: vi.fn() };
  render(<PlaylistSelectModal {...actions} trackIds={[7, 8]} playlists={playlists} albums={[]} loc={loc} />);
  return actions;
}

describe('PlaylistSelectModal', () => {
  afterEach(cleanup);

  it('finds a playlist by name and closes once the songs are in it', async () => {
    const { onSelectPlaylist, onClose } = renderModal(['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].map((name, i) => playlist(i + 1, name)));
    const search = screen.getByRole('textbox', { name: loc.playlists.searchPlaylists });

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText(fmt(loc.playlists.noMatchingPlaylists, 'zzz'))).toBeTruthy();

    fireEvent.change(search, { target: { value: 'sev' } });
    fireEvent.click(screen.getByRole('button', { name: /Seven/ }));
    expect(onSelectPlaylist).toHaveBeenCalledExactlyOnceWith(7, [7, 8]);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('says that there are no playlists yet and creates the first one', async () => {
    const { onCreateAndAdd, onClose } = renderModal([]);
    onCreateAndAdd.mockResolvedValueOnce(false);
    expect(screen.getByText(loc.playlists.noneYet)).toBeTruthy();

    const name = screen.getByRole<HTMLInputElement>('textbox', { name: loc.playlists.quickCreatePlaceholder });
    fireEvent.change(name, { target: { value: ' Night ' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(onCreateAndAdd).toHaveBeenCalledExactlyOnceWith('Night', [7, 8]);

    // It failed: the name is still there for another try.
    await waitFor(() => expect(screen.getByRole('button', { name: loc.playlists.createAndAdd }).getAttribute('aria-busy')).toBeNull());
    expect(name.value).toBe(' Night ');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
