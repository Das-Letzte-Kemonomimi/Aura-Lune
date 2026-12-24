import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import type { BackupPreview } from '../../../types/backup';
import { fmt } from '../../../utils/fmt';
import { BackupGroup } from './BackupGroup';

const loc = getTranslations('en');
const t = loc.backup;
const showMessage = vi.fn();
const onRestored = vi.fn(() => Promise.resolve());

const preview: BackupPreview = {
  app_version: '3.1.0',
  created_at: 1_780_000_000,
  parts: [
    { part: 'settings', count: 12 },
    { part: 'playlists', count: 3 },
    { part: 'plays', count: 900 },
  ],
  songs_total: 40,
  songs_matched: 38,
};

/** Answers of the backend by command; a function gets the arguments. */
function answer(commands: Record<string, unknown>) {
  invokeMock.mockImplementation((cmd: string, args?: unknown) => {
    const value = commands[cmd];
    return Promise.resolve(typeof value === 'function' ? value(args) : value);
  });
}

async function renderGroup() {
  render(<BackupGroup loc={loc} language="en" showMessage={showMessage} onRestored={onRestored} />);
  await act(async () => {});
}

const argsOf = (cmd: string) => invokeMock.mock.calls.find(([name]) => name === cmd)?.[1];
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const part = (title: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${title}`) });

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('creating a backup', () => {
  it('saves the ticked parts with the preferences of the interface', async () => {
    localStorage.setItem('auralune_ui_scale', '1.2');
    answer({
      pick_save_destination: '/home/me/a.auralune-backup',
      create_backup: { path: '/home/me/a.auralune-backup', size_bytes: 2048, parts: [] },
    });
    await renderGroup();
    click(t.create);
    fireEvent.click(part(t.parts.plays.title));
    click(t.chooseDestination);

    expect((await screen.findByRole('status')).textContent).toBe(fmt(t.saved, '2 KB', '/home/me/a.auralune-backup'));
    expect(argsOf('create_backup')).toEqual({
      destination: '/home/me/a.auralune-backup',
      parts: ['settings', 'sound', 'themes', 'playlists', 'favourites'],
      interface: { settings: { auralune_ui_scale: '1.2' }, sound: {} },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the choice when the save dialog is cancelled', async () => {
    answer({ pick_save_destination: null });
    await renderGroup();
    click(t.create);
    fireEvent.click(part(t.parts.plays.title));
    click(t.chooseDestination);
    await act(async () => {});

    expect(argsOf('create_backup')).toBeUndefined();
    expect(part(t.parts.plays.title).checked).toBe(false);
  });
});

describe('restoring a backup', () => {
  async function openPreview(extra: Record<string, unknown> = {}) {
    answer({
      pick_custom_file: '/home/me/a.auralune-backup',
      inspect_backup: preview,
      restore_backup: { songs_matched: 38, songs_waiting: 2, skipped: 0 },
      ...extra,
    });
    await renderGroup();
    click(t.restore);
    return within(await screen.findByRole('dialog', { name: t.restoreTitle }));
  }

  it('shows what the file holds and adds the chosen parts', async () => {
    const dialog = await openPreview();
    expect(dialog.getByText(new RegExp(fmt(t.songsFound, 38, 40)))).toBeTruthy();
    expect(dialog.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(part(t.parts.settings.title));

    fireEvent.click(dialog.getByRole('button', { name: t.restoreAction }));
    expect((await screen.findByRole('status')).textContent).toBe(`${t.restored} ${fmt(t.restoredWaiting, 2)}`);
    expect(argsOf('restore_backup')).toEqual({
      path: '/home/me/a.auralune-backup',
      parts: ['playlists', 'plays'],
      mode: 'add',
      interface: { settings: {}, sound: {} },
    });
    expect(onRestored).toHaveBeenCalledOnce();
  });

  it('says that the app restarts for settings', async () => {
    const dialog = await openPreview({ restore_backup: null });
    expect(dialog.getByText(t.needsRestart)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: t.restoreAction }));
    expect((await screen.findByRole('status')).textContent).toBe(loc.maintenance.restarting);
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('cannot replace a part with nothing', async () => {
    const dialog = await openPreview({
      inspect_backup: { ...preview, parts: [{ part: 'playlists', count: 3 }, { part: 'plays', count: 0 }] },
    });
    expect(part(t.parts.plays.title).disabled).toBe(true);

    fireEvent.click(dialog.getByRole('tab', { name: t.modeReplace }));
    fireEvent.click(dialog.getByRole('button', { name: t.replaceAction }));
    await screen.findByRole('status');
    expect(argsOf('restore_backup')).toMatchObject({ parts: ['playlists'], mode: 'replace' });
  });

  it('warns before it replaces', async () => {
    const dialog = await openPreview();
    fireEvent.click(dialog.getByRole('tab', { name: t.modeReplace }));
    expect(dialog.getByRole('alert').textContent).toBe(t.modeReplaceWarning);

    fireEvent.click(dialog.getByRole('button', { name: t.replaceAction }));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(argsOf('restore_backup')).toMatchObject({ mode: 'replace' });
  });

  it('says why a restore failed and leaves the dialog open', async () => {
    const dialog = await openPreview({
      restore_backup: () => Promise.reject({ code: 'validation', command: 'restore_backup', message: 'damaged' }),
    });
    fireEvent.click(dialog.getByRole('button', { name: t.restoreAction }));
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('damaged'), true));
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: t.restoreTitle })).toBeTruthy();
  });
});

describe('waiting songs', () => {
  it('can be discarded after a question', async () => {
    let waiting = 7;
    answer({
      count_waiting_songs: () => waiting,
      discard_waiting_songs: () => {
        waiting = 0;
      },
    });
    await renderGroup();
    expect(screen.getByText(fmt(t.waitingTitle, 7))).toBeTruthy();
    click(t.discard);
    expect(argsOf('discard_waiting_songs')).toBeUndefined();

    const question = within(screen.getByRole('dialog', { name: t.discardTitle }));
    fireEvent.click(question.getByRole('button', { name: t.discard }));
    await waitFor(() => expect(screen.queryByText(fmt(t.waitingTitle, 7))).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('discard_waiting_songs');
  });
});
