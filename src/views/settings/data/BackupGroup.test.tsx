import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useBackupManager } from '../../../hooks/useBackupManager';
import { getTranslations } from '../../../i18n';
import { invokeMock } from '../../../test/ipcMock';
import { renderInSettings } from '../../../test/settingsWindow';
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

function Page() {
  const backup = useBackupManager({ loc, showMessage, onRestored });
  return <BackupGroup loc={loc} language="en" busy={backup.isBusy} backup={backup} />;
}

async function renderGroup() {
  const settings = renderInSettings(<Page />);
  await act(async () => {});
  return settings;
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
    expect(screen.queryByRole('region', { name: t.createTitle })).toBeNull();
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
    const settings = await renderGroup();
    screen.getByRole('button', { name: t.restore }).focus();
    click(t.restore);
    return { ...settings, ...within(await screen.findByRole('region', { name: t.restoreTitle })) };
  }

  it('shows what the file holds and adds the chosen parts', async () => {
    const step = await openPreview();
    expect(step.getByText(new RegExp(fmt(t.songsFound, 38, 40)))).toBeTruthy();
    expect(step.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(part(t.parts.settings.title));

    fireEvent.click(step.getByRole('button', { name: t.restoreAction }));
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
    const step = await openPreview({ restore_backup: null });
    expect(step.getByText(t.needsRestart)).toBeTruthy();
    fireEvent.click(step.getByRole('button', { name: t.restoreAction }));
    expect((await screen.findByRole('status')).textContent).toBe(loc.maintenance.restarting);
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('cannot replace a part with nothing', async () => {
    const step = await openPreview({
      inspect_backup: { ...preview, parts: [{ part: 'playlists', count: 3 }, { part: 'plays', count: 0 }] },
    });
    expect(part(t.parts.plays.title).disabled).toBe(true);

    fireEvent.click(step.getByRole('tab', { name: t.modeReplace }));
    fireEvent.click(step.getByRole('button', { name: t.replaceAction }));
    await screen.findByRole('status');
    expect(argsOf('restore_backup')).toMatchObject({ parts: ['playlists'], mode: 'replace' });
  });

  it('warns before it replaces', async () => {
    const step = await openPreview();
    fireEvent.click(step.getByRole('tab', { name: t.modeReplace }));
    expect(step.getByRole('alert').textContent).toBe(t.modeReplaceWarning);

    fireEvent.click(step.getByRole('button', { name: t.replaceAction }));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(argsOf('restore_backup')).toMatchObject({ mode: 'replace' });
  });

  it('says why a restore failed and stays at the question', async () => {
    const step = await openPreview({
      restore_backup: () => Promise.reject({ code: 'validation', command: 'restore_backup', message: 'damaged' }),
    });
    fireEvent.click(step.getByRole('button', { name: t.restoreAction }));
    await waitFor(() => expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('damaged'), true));
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: t.restoreTitle })).toBeTruthy();
  });

  it('cannot be left while it restores', async () => {
    let finish: (summary: unknown) => void = () => {};
    const step = await openPreview({ restore_backup: () => new Promise((resolve) => { finish = resolve; }) });
    fireEvent.click(step.getByRole('button', { name: t.restoreAction }));

    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: loc.settings.close }));
    expect(step.onClose).not.toHaveBeenCalled();
    expect(step.getByRole<HTMLButtonElement>('button', { name: loc.common.back }).disabled).toBe(true);

    await act(async () => finish({ songs_matched: 38, songs_waiting: 0, skipped: 0 }));
    expect(screen.queryByRole('region', { name: t.restoreTitle })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: t.restore }));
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

    const question = within(screen.getByRole('dialog', { name: t.discardConfirm }));
    fireEvent.click(question.getByRole('button', { name: t.discardConfirm }));
    await waitFor(() => expect(screen.queryByText(fmt(t.waitingTitle, 7))).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('discard_waiting_songs');
  });
});
