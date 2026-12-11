import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { ServerPlaylistActions } from './ServerPlaylistActions';

const loc = getTranslations('en');
const s = loc.serverSync;
const playlist = { id: 'p-1', provider_id: 'jellyfin', kind: 'playlist' as const, title: 'Road trip', subtitle: null, cover_url: null, tracks: [] };

afterEach(cleanup);

function renderActions() {
  const handlers = { onRenamed: vi.fn(), onDeleted: vi.fn(), showMessage: vi.fn() };
  render(<ServerPlaylistActions loc={loc} playlist={playlist} {...handlers} />);
  return handlers;
}

describe('ServerPlaylistActions', () => {
  it('renames the playlist on the server', async () => {
    const { onRenamed } = renderActions();

    fireEvent.click(screen.getByRole('button', { name: s.rename }));
    const field = screen.getByRole('textbox', { name: s.rename });
    fireEvent.change(field, { target: { value: '  Night drive ' } });
    fireEvent.submit(field.closest('form') as HTMLFormElement);

    await waitFor(() => expect(onRenamed).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith('server_rename_playlist', { providerId: 'jellyfin', playlistId: 'p-1', name: 'Night drive' });
  });

  it('deletes only after the user confirms', async () => {
    const { onDeleted } = renderActions();

    fireEvent.click(screen.getByRole('button', { name: s.deletePlaylist }));
    expect(invokeMock).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole('button', { name: s.deletePlaylist });
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith('server_delete_playlist', { providerId: 'jellyfin', playlistId: 'p-1' });
  });

  it('reports a refusal and stays on the page', async () => {
    invokeMock.mockRejectedValueOnce({ code: 'validation', message: 'Not your playlist' });
    const { onDeleted, showMessage } = renderActions();

    fireEvent.click(screen.getByRole('button', { name: s.deletePlaylist }));
    const buttons = screen.getAllByRole('button', { name: s.deletePlaylist });
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('Not your playlist'), true));
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
