import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import type { CatalogItem } from '../../../types/integrations';
import { ServerTrackMenu } from './ServerTrackMenu';

const loc = getTranslations('en');
const s = loc.serverSync;

const track: CatalogItem = {
  id: 'tr-1',
  provider_id: 'navidrome',
  kind: 'track',
  title: 'Opening',
  subtitle: 'Band',
  album: null,
  duration_ms: 180_000,
  cover_url: null,
  explicit: false,
  browse_params: null,
};

let rating: number | null = 2;

beforeEach(() => {
  rating = 2;
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'server_track_state') return { favorite: false, rating };
    if (command === 'server_playlists') return [{ id: 'p-1', name: 'Road trip', track_count: 3 }];
    return undefined;
  });
});
afterEach(cleanup);

async function openMenu(playlist?: { id: string; onChanged: () => void }) {
  render(<ServerTrackMenu loc={loc} track={track} index={4} playlist={playlist} />);
  expect(invokeMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: `${s.menuLabel}: Opening` }));
  await screen.findByRole('button', { name: s.favorite });
}

describe('ServerTrackMenu', () => {
  it('saves a favorite and a rating on the server', async () => {
    await openMenu();

    fireEvent.click(screen.getByRole('button', { name: s.favorite }));
    await screen.findByRole('button', { name: s.unfavorite });
    expect(invokeMock).toHaveBeenCalledWith('server_set_favorite', { providerId: 'navidrome', trackId: 'tr-1', favorite: true });

    fireEvent.click(screen.getByRole('button', { name: loc.library.ratingTooltip.replace('{0}', '5') }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('server_set_rating', { providerId: 'navidrome', trackId: 'tr-1', rating: 5 }));
  });

  it('hides the stars when the server has none', async () => {
    rating = null;
    await openMenu();
    expect(screen.queryByRole('button', { name: loc.library.ratingTooltip.replace('{0}', '5') })).toBeNull();
  });

  it('adds the track to a server playlist', async () => {
    await openMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Road trip' }));

    expect(await screen.findByRole('status')).toHaveProperty('textContent', s.added.replace('{0}', 'Road trip'));
    expect(invokeMock).toHaveBeenCalledWith('server_add_to_playlist', { providerId: 'navidrome', playlistId: 'p-1', trackIds: ['tr-1'] });
  });

  it('removes the track by its position and reloads the playlist', async () => {
    const onChanged = vi.fn();
    await openMenu({ id: 'p-1', onChanged });

    fireEvent.click(screen.getByRole('button', { name: s.removeFromPlaylist }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith('server_remove_from_playlist', { providerId: 'navidrome', playlistId: 'p-1', index: 4, trackId: 'tr-1' });
  });

  it('shows why the server refused a change', async () => {
    await openMenu();
    invokeMock.mockRejectedValueOnce({ code: 'network', message: 'Server unreachable' });

    fireEvent.click(screen.getByRole('button', { name: s.favorite }));

    expect((await screen.findByRole('alert')).textContent).toContain('Server unreachable');
  });
});
