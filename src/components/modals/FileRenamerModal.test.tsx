import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import type { RenamePreviewItem } from '../../types/library';
import { FileRenamerModal } from './FileRenamerModal';

const loc = getTranslations('en').fileRenamer;

const tracks = [1, 2, 3].map((id) => ({ id }));

const previews: RenamePreviewItem[] = tracks.map((track) => ({
  track_id: track.id,
  old_path: `/music/${track.id}.flac`,
  new_path: `/music/Artist - Song ${track.id}.flac`,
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

  it('asks before it overwrites a file', async () => {
    const taken = [{ ...previews[0], will_overwrite: true }, ...previews.slice(1)];
    invokeMock.mockImplementation((cmd) => Promise.resolve(cmd === 'preview_rename_tracks' ? taken : 3));
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={vi.fn()} currentLang="en" />);

    fireEvent.click(await screen.findByRole('button', { name: fmt(loc.renameBtn, 3) }));
    expect(screen.getByText(loc.confirmOverwrite)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith('execute_rename_tracks', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: loc.overwriteFiles }));
    expect(await screen.findByText(fmt(loc.renameSuccess, 3))).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('execute_rename_tracks', expect.objectContaining({ allowOverwrite: true }));
  });

  it('waits for the names of a changed pattern before it renames', async () => {
    invokeMock.mockResolvedValue(previews);
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={vi.fn()} currentLang="en" />);
    const renameButton = await screen.findByRole<HTMLButtonElement>('button', { name: fmt(loc.renameBtn, 3) });
    expect(renameButton.disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: loc.presetArtistTitle }));
    expect(renameButton.disabled).toBe(true);

    await waitFor(() => expect(renameButton.disabled).toBe(false));
  });

  it('does not rename by the old names when the new ones could not be worked out', async () => {
    invokeMock.mockResolvedValue(previews);
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={vi.fn()} currentLang="en" />);
    await screen.findByRole('button', { name: fmt(loc.renameBtn, 3) });

    invokeMock.mockRejectedValue(new Error('bad pattern'));
    fireEvent.click(screen.getByRole('button', { name: loc.presetArtistTitle }));

    await screen.findByRole('alert');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: fmt(loc.renameBtn, 0) }).disabled).toBe(true);
  });

  it('counts files that only move to another folder, and leaves out names that cannot be used', async () => {
    invokeMock.mockResolvedValue([
      { ...previews[0], new_path: '/music/Artist/1.flac' },
      { ...previews[1], new_path: '', is_valid: false, error: 'Invalid character' },
      { ...previews[2], new_path: previews[2].old_path },
    ]);
    render(<FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={vi.fn()} currentLang="en" />);

    expect(await screen.findByRole('button', { name: fmt(loc.renameBtn, 1) })).toBeTruthy();
    expect(screen.getAllByText(loc.statusRename)).toHaveLength(1);
    expect(screen.getAllByText(loc.statusUnchanged)).toHaveLength(1);
    expect(screen.getByText(fmt(loc.renameError, 'Invalid character'))).toBeTruthy();
  });

  it('reloads the library when the dialog is closed before the renaming ends', async () => {
    let finish: (renamed: number) => void = () => {};
    invokeMock.mockImplementation((cmd) =>
      cmd === 'preview_rename_tracks' ? Promise.resolve(previews) : new Promise((resolve) => (finish = resolve)),
    );
    const onRenamedSuccess = vi.fn();
    render(
      <FileRenamerModal tracks={tracks} onClose={vi.fn()} onRenamedSuccess={onRenamedSuccess} currentLang="en" />,
    );
    fireEvent.click(await screen.findByRole('button', { name: fmt(loc.renameBtn, 3) }));
    cleanup();
    finish(3);

    await waitFor(() => expect(onRenamedSuccess).toHaveBeenCalledTimes(1));
  });
});
