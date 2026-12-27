import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import { FileRenamerModal, type RenamePreviewItemDto } from './FileRenamerModal';

const loc = getTranslations('en').fileRenamer;

const tracks = [1, 2, 3].map((id) => ({
  id,
  title: `Song ${id}`,
  artist: 'Artist',
  path: `/music/${id}.flac`,
}));

const previews: RenamePreviewItemDto[] = tracks.map((track) => ({
  track_id: track.id,
  old_path: track.path,
  new_path: `/music/Artist - ${track.title}.flac`,
  will_overwrite: false,
  is_valid: true,
  error: null,
}));

/** Renames all three files; the backend answers that `renamed` of them have a new name. */
async function rename(renamed: number) {
  invokeMock.mockImplementation((cmd) =>
    Promise.resolve(cmd === 'preview_rename_tracks' ? previews : renamed),
  );
  const onRenamedSuccess = vi.fn();
  render(
    <FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={onRenamedSuccess} currentLang="en" />,
  );
  fireEvent.click(await screen.findByRole('button', { name: fmt(loc.renameBtn, 3) }));
  return onRenamedSuccess;
}

describe('FileRenamerModal', () => {
  afterEach(cleanup);

  it('reports success when every file was renamed', async () => {
    const onRenamedSuccess = await rename(3);

    expect(await screen.findByText(fmt(loc.renameSuccess, 3))).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onRenamedSuccess).toHaveBeenCalledTimes(1);
  });

  it('warns with both numbers when some files were not renamed', async () => {
    const onRenamedSuccess = await rename(2);

    expect((await screen.findByRole('alert')).textContent).toBe(fmt(loc.renamePartial, 2, 3));
    expect(screen.queryByText(fmt(loc.renameSuccess, 2))).toBeNull();
    expect(onRenamedSuccess).toHaveBeenCalledTimes(1);
  });

  it('does not report a success when no file was renamed', async () => {
    const onRenamedSuccess = await rename(0);

    expect((await screen.findByRole('alert')).textContent).toBe(fmt(loc.renamePartial, 0, 3));
    expect(onRenamedSuccess).not.toHaveBeenCalled();
  });

  it('waits for the names of a changed pattern before it renames', async () => {
    invokeMock.mockResolvedValue(previews);
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} currentLang="en" />);
    const renameButton = await screen.findByRole<HTMLButtonElement>('button', { name: fmt(loc.renameBtn, 3) });
    expect(renameButton.disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: loc.presetArtistTitle }));
    expect(renameButton.disabled).toBe(true);

    await waitFor(() => expect(renameButton.disabled).toBe(false));
  });

  it('does not rename by the old names when the new ones could not be worked out', async () => {
    invokeMock.mockResolvedValue(previews);
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} currentLang="en" />);
    await screen.findByRole('button', { name: fmt(loc.renameBtn, 3) });

    invokeMock.mockRejectedValue(new Error('bad pattern'));
    fireEvent.click(screen.getByRole('button', { name: loc.presetArtistTitle }));

    await screen.findByRole('alert');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: fmt(loc.renameBtn, 0) }).disabled).toBe(true);
  });
});
