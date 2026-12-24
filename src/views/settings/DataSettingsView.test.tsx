import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { fmt } from '../../utils/fmt';
import { DataSettingsView } from './DataSettingsView';

const loc = getTranslations('en');
const t = loc.maintenance;
const parts = loc.backup.parts;
const showMessage = vi.fn();
const onDataChanged = vi.fn(() => Promise.resolve());
const preferences = { settings: { auralune_ui_scale: '1.2' }, sound: {} };

function answer(commands: Record<string, unknown>) {
  invokeMock.mockImplementation((cmd: string, args?: unknown) => {
    const value = commands[cmd];
    return Promise.resolve(typeof value === 'function' ? value(args) : value);
  });
}

async function renderPage() {
  render(
    <DataSettingsView
      loc={loc}
      language="en"
      showMessage={showMessage}
      onDataChanged={onDataChanged}
      libraryRefresh={{ running: false, phase: '', processed: 0, total: 0 }}
    />,
  );
  await act(async () => {});
}

const argsOf = (cmd: string) => invokeMock.mock.calls.find(([name]) => name === cmd)?.[1];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const ask = (name: string) => {
  click(name);
  return within(screen.getByRole('dialog', { name }));
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('auralune_ui_scale', '1.2');
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('resets', () => {
  it('resets a part after a question and reloads the app data', async () => {
    answer({ reset_data: false });
    await renderPage();
    const heading = fmt(t.resetTitle, parts.plays.title);
    const dialog = ask(heading);
    expect(dialog.getByText(t.stays.plays)).toBeTruthy();
    expect(argsOf('reset_data')).toBeUndefined();

    fireEvent.click(dialog.getByRole('button', { name: t.resetAction }));
    expect((await screen.findByRole('status')).textContent).toBe(fmt(t.resetDone, parts.plays.title));
    expect(argsOf('reset_data')).toEqual({ target: 'plays', interface: preferences });
    expect(onDataChanged).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says that the app restarts when it does', async () => {
    answer({ reset_data: true });
    await renderPage();
    const dialog = ask(fmt(t.resetTitle, parts.sound.title));
    fireEvent.click(dialog.getByRole('button', { name: t.resetAction }));
    expect((await screen.findByRole('status')).textContent).toBe(t.restarting);
    expect(onDataChanged).not.toHaveBeenCalled();
  });

  it('resets everything only once that is understood', async () => {
    answer({ reset_data: true });
    await renderPage();
    const dialog = ask(t.everythingTitle);
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: t.resetAction });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox', { name: t.understand }));
    fireEvent.click(confirm);
    await waitFor(() => expect(argsOf('reset_data')).toEqual({ target: 'everything', interface: preferences }));
  });

  it('saves a backup of the part first when asked to', async () => {
    answer({ pick_save_destination: '/a.auralune-backup', create_backup: { path: '', size_bytes: 1, parts: [] }, reset_data: false });
    await renderPage();
    const dialog = ask(fmt(t.resetTitle, parts.playlists.title));
    fireEvent.click(dialog.getByRole('checkbox', { name: t.backupFirst }));
    fireEvent.click(dialog.getByRole('button', { name: t.resetAction }));
    await screen.findByRole('status');
    expect(argsOf('create_backup')).toMatchObject({ destination: '/a.auralune-backup', parts: ['playlists'] });
    const order = invokeMock.mock.calls.map(([name]) => name);
    expect(order.indexOf('create_backup')).toBeLessThan(order.indexOf('reset_data'));
  });

  it.each([
    ['is cancelled', { pick_save_destination: null }],
    ['fails', { pick_save_destination: '/a', create_backup: () => Promise.reject(new Error('disk full')) }],
  ])('resets nothing when the backup before it %s', async (_name, commands) => {
    answer(commands);
    await renderPage();
    const dialog = ask(fmt(t.resetTitle, parts.playlists.title));
    fireEvent.click(dialog.getByRole('checkbox', { name: t.backupFirst }));
    fireEvent.click(dialog.getByRole('button', { name: t.resetAction }));
    await act(async () => {});
    expect(argsOf('reset_data')).toBeUndefined();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('rebuilds the library', async () => {
    answer({ rebuild_library: { tracks_checked: 12 } });
    await renderPage();
    const dialog = ask(t.rebuildTitle);
    fireEvent.click(dialog.getByRole('button', { name: t.rebuildTitle }));
    expect((await screen.findByRole('status')).textContent).toBe(fmt(t.rebuilt, 12));
    expect(argsOf('rebuild_library')).toEqual({ interface: preferences });
    expect(onDataChanged).toHaveBeenCalledOnce();
  });
});

describe('safety copies', () => {
  const copy = { file_name: 'safety-1780000000.db', reason: 'reset_plays', created_at: 1_780_000_000, size_bytes: 2048 };

  it('goes back to a copy after a question', async () => {
    answer({ list_safety_copies: [copy] });
    await renderPage();
    expect(screen.getByText(new RegExp(fmt(t.reasons.reset, parts.plays.title)))).toBeTruthy();
    click(t.copyRestore);
    const dialog = within(screen.getByRole('dialog', { name: t.copyRestoreTitle }));
    fireEvent.click(dialog.getByRole('button', { name: t.copyRestoreConfirm }));
    expect((await screen.findByRole('status')).textContent).toBe(t.restarting);
    expect(argsOf('restore_safety_copy')).toEqual({ fileName: copy.file_name, interface: preferences });
  });

  it('deletes a copy after a question', async () => {
    let copies = [copy];
    answer({ list_safety_copies: () => copies, delete_safety_copy: () => { copies = []; } });
    await renderPage();
    click(t.copyDelete);
    const dialog = within(screen.getByRole('dialog', { name: t.copyDeleteTitle }));
    fireEvent.click(dialog.getByRole('button', { name: t.copyDelete }));
    expect(await screen.findByText(t.copiesEmpty)).toBeTruthy();
    expect(argsOf('delete_safety_copy')).toEqual({ fileName: copy.file_name });
  });
});
