import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { renderInSettings } from '../../test/settingsWindow';
import { fmt } from '../../utils/fmt';
import { DataSettingsView } from './DataSettingsView';

const loc = getTranslations('en');
const t = loc.maintenance;
const repair = loc.repair;
const parts = loc.backup.parts;
const showMessage = vi.fn();
const onDataChanged = vi.fn(() => Promise.resolve());
const preferences = { settings: { auralune_ui_scale: '1.2' }, sound: {} };

function answer(answers: Record<string, unknown>) {
  const commands: Record<string, unknown> = { search_get_cache_stats: { used_bytes: 0 }, ...answers };
  invokeMock.mockImplementation((cmd: string, args?: unknown) => {
    const value = commands[cmd];
    return Promise.resolve(typeof value === 'function' ? value(args) : value);
  });
}

/** Starts and ends a scan of the library that the page did not ask for. */
let setScanning: (running: boolean) => void = () => {};

function Page() {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    setScanning = setRunning;
  }, []);
  return (
    <DataSettingsView
      loc={loc}
      language="en"
      showMessage={showMessage}
      onDataChanged={onDataChanged}
      libraryRefresh={{ running, phase: '', processed: 0, total: 0 }}
    />
  );
}

async function renderPage() {
  const settings = renderInSettings(<Page />);
  await act(async () => {});
  return settings;
}

const argsOf = (cmd: string) => invokeMock.mock.calls.find(([name]) => name === cmd)?.[1];
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const isDisabled = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled;
const ask = (name: string) => {
  click(name);
  return within(screen.getByRole('region', { name }));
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

    fireEvent.click(dialog.getByRole('button', { name: heading }));
    expect((await screen.findByRole('status')).textContent).toBe(fmt(t.resetDone, parts.plays.title));
    expect(argsOf('reset_data')).toEqual({ target: 'plays', interface: preferences });
    expect(onDataChanged).toHaveBeenCalledOnce();
    expect(screen.queryByRole('region', { name: heading })).toBeNull();
  });

  it('says that the app restarts when it does', async () => {
    answer({ reset_data: true });
    await renderPage();
    const heading = fmt(t.resetTitle, parts.sound.title);
    fireEvent.click(ask(heading).getByRole('button', { name: heading }));
    expect((await screen.findByRole('status')).textContent).toBe(t.restarting);
    expect(onDataChanged).not.toHaveBeenCalled();
  });

  it('resets everything only once that is understood', async () => {
    answer({ reset_data: true });
    await renderPage();
    const dialog = ask(t.everythingTitle);
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: t.everythingTitle });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox', { name: t.understand }));
    fireEvent.click(confirm);
    await waitFor(() => expect(argsOf('reset_data')).toEqual({ target: 'everything', interface: preferences }));
  });

  it('saves a backup of the part first when asked to', async () => {
    answer({ pick_save_destination: '/a.auralune-backup', create_backup: { path: '', size_bytes: 1, parts: [] }, reset_data: false });
    await renderPage();
    const heading = fmt(t.resetTitle, parts.playlists.title);
    const dialog = ask(heading);
    fireEvent.click(dialog.getByRole('checkbox', { name: t.backupFirst }));
    fireEvent.click(dialog.getByRole('button', { name: heading }));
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
    const heading = fmt(t.resetTitle, parts.playlists.title);
    const dialog = ask(heading);
    fireEvent.click(dialog.getByRole('checkbox', { name: t.backupFirst }));
    fireEvent.click(dialog.getByRole('button', { name: heading }));
    await act(async () => {});
    expect(argsOf('reset_data')).toBeUndefined();
    expect(screen.getByRole('region', { name: heading })).toBeTruthy();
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

  it('shows the page while it rebuilds, where nothing else can be started', async () => {
    let finish: (summary: unknown) => void = () => {};
    answer({ rebuild_library: () => new Promise((resolve) => { finish = resolve; }) });
    await renderPage();
    const confirm = ask(t.rebuildTitle).getByRole('button', { name: t.rebuildTitle });
    await act(async () => fireEvent.click(confirm));
    const question = () => screen.queryByRole('region', { name: t.rebuildTitle });
    expect(question()).toBeNull();
    expect(isDisabled(loc.backup.create)).toBe(true);
    expect(isDisabled(loc.backup.restore)).toBe(true);

    // The scan ends before the app data is loaded again.
    act(() => setScanning(true));
    act(() => setScanning(false));
    expect(question()).toBeNull();
    await act(async () => finish({ tracks_checked: 12 }));
    expect(question()).toBeNull();
    expect(isDisabled(loc.backup.create)).toBe(false);
  });
});

describe('the step a question is shown in', () => {
  const heading = fmt(t.resetTitle, parts.plays.title);

  it.each([heading, t.rebuildTitle])('stays open and can be left while the library is scanned: %s', async (name) => {
    answer({});
    await renderPage();
    const step = ask(name);
    const confirm = step.getByRole<HTMLButtonElement>('button', { name });
    act(() => setScanning(true));
    expect(confirm.disabled).toBe(true);
    expect(confirm.getAttribute('aria-busy')).toBeNull();

    act(() => setScanning(false));
    expect(confirm.disabled).toBe(false);
    act(() => setScanning(true));
    fireEvent.click(step.getByRole('button', { name: loc.common.back }));
    expect(screen.queryByRole('region', { name })).toBeNull();
    expect(isDisabled(name)).toBe(true);
  });

  it('cannot be opened while the listener picks a backup file', async () => {
    let pick: (path: string | null) => void = () => {};
    answer({ pick_custom_file: () => new Promise((resolve) => { pick = resolve; }) });
    await renderPage();
    click(loc.backup.restore);
    expect(isDisabled(heading)).toBe(true);
    expect(isDisabled(repair.redoTitle)).toBe(true);
    await act(async () => pick(null));
    expect(isDisabled(heading)).toBe(false);
  });

  it('returns to the page and to its button with Back and with Escape', async () => {
    answer({});
    const { onClose } = await renderPage();
    const opener = screen.getByRole('button', { name: heading });
    opener.focus();
    const back = ask(heading).getByRole('button', { name: loc.common.back });
    expect(document.activeElement).toBe(back);
    expect(opener.closest('[inert]')).toBeTruthy();

    fireEvent.click(back);
    expect(screen.queryByRole('region', { name: heading })).toBeNull();
    expect(opener.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(opener);

    ask(heading);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: heading })).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('gives way to the page when its tab is chosen again', async () => {
    answer({});
    const { onSelectTab } = await renderPage();
    ask(heading);
    fireEvent.click(screen.getByRole('tab', { name: loc.settings.nav.data }));
    expect(screen.queryByRole('region', { name: heading })).toBeNull();
    expect(onSelectTab).not.toHaveBeenCalled();
  });
});

describe('repair', () => {
  const healthy = { damage: [], loose_rows: 0, search_ok: true };
  const broken = { damage: ['row 1 missing from index'], loose_rows: 3, search_ok: false };

  it('says when a check finds nothing', async () => {
    answer({ check_database: healthy });
    await renderPage();
    click(repair.checkLabel);
    expect((await screen.findByRole('status')).textContent).toBe(repair.healthy);
    expect(screen.queryByRole('button', { name: repair.repairButton })).toBeNull();
  });

  it('names the problems and repairs them', async () => {
    answer({ check_database: broken, repair_database: healthy });
    await renderPage();
    click(repair.checkLabel);
    const problems = await screen.findByRole('alert');
    expect(problems.textContent).toContain(repair.damaged);
    expect(problems.textContent).toContain(fmt(repair.looseRows, 3));
    expect(problems.textContent).toContain(repair.searchBroken);

    click(repair.repairButton);
    expect((await screen.findByRole('status')).textContent).toBe(repair.repaired);
    expect(argsOf('repair_database')).toEqual({ interface: preferences });
    expect(onDataChanged).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('points to the safety copies when damage remains', async () => {
    answer({ check_database: broken, repair_database: { ...healthy, damage: ['page 9 is bad'] } });
    await renderPage();
    click(repair.checkLabel);
    fireEvent.click(await screen.findByRole('button', { name: repair.repairButton }));
    expect(await screen.findByText(repair.stillDamaged)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each([
    ['thumbnails', 'clear_thumbnail_cache'],
    ['streams', 'search_clear_stream_cache'],
  ] as const)('clears the %s and says how much that freed', async (kind, command) => {
    answer({ get_thumbnail_cache_size: 2048, search_get_cache_stats: { used_bytes: 4096 }, [command]: 1024 });
    await renderPage();
    click(fmt(repair.clearLabel, repair.caches[kind].title));
    expect((await screen.findByRole('status')).textContent).toBe(fmt(repair.cleared, '1 KB'));
  });

  it('keeps the caches in a section of their own, right above the repair tools', async () => {
    answer({});
    await renderPage();
    const buttons = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    const first = buttons.indexOf(fmt(repair.clearLabel, repair.caches.thumbnails.title));
    expect(buttons.slice(first, first + 3)).toEqual([
      fmt(repair.clearLabel, repair.caches.thumbnails.title),
      fmt(repair.clearLabel, repair.caches.streams.title),
      repair.checkLabel,
    ]);
    const heading = screen.getByText(repair.cacheTitle);
    const cacheButton = screen.getByRole('button', { name: buttons[first]! });
    expect(heading.compareDocumentPosition(cacheButton)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('redoes only the chosen analysis', async () => {
    answer({});
    await renderPage();
    const dialog = ask(repair.redoTitle);
    const confirm = dialog.getByRole<HTMLButtonElement>('button', { name: repair.redoTitle });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox', { name: repair.kinds.harmony }));
    fireEvent.click(dialog.getByRole('checkbox', { name: repair.kinds.waveforms }));
    fireEvent.click(confirm);
    expect((await screen.findByRole('status')).textContent).toBe(repair.redone);
    expect(argsOf('redo_analysis')).toEqual({ kinds: ['waveforms', 'harmony'] });
  });
});

describe('safety copies', () => {
  const copy = { file_name: 'safety-1780000000.db', reason: 'reset_plays', created_at: 1_780_000_000, size_bytes: 2048, damaged: false };

  it('goes back to a copy after a question', async () => {
    answer({ list_safety_copies: [copy] });
    await renderPage();
    expect(screen.getByText(new RegExp(fmt(t.reasons.reset, parts.plays.title)))).toBeTruthy();
    click(t.copyRestore);
    const dialog = within(screen.getByRole('dialog', { name: t.copyRestoreConfirm }));
    fireEvent.click(dialog.getByRole('button', { name: t.copyRestoreConfirm }));
    expect((await screen.findByRole('status')).textContent).toBe(t.restarting);
    expect(argsOf('restore_safety_copy')).toEqual({ fileName: copy.file_name, interface: preferences });
  });

  it('deletes a copy after a question', async () => {
    let copies = [copy];
    answer({ list_safety_copies: () => copies, delete_safety_copy: () => { copies = []; } });
    await renderPage();
    click(t.copyDelete);
    const dialog = within(screen.getByRole('dialog', { name: t.copyDelete }));
    fireEvent.click(dialog.getByRole('button', { name: t.copyDelete }));
    expect(await screen.findByText(t.copiesEmpty)).toBeTruthy();
    expect(argsOf('delete_safety_copy')).toEqual({ fileName: copy.file_name });
  });

  it('says that a copy is from before an update of the app', async () => {
    answer({ list_safety_copies: [{ ...copy, reason: 'app_update' }] });
    await renderPage();
    expect(screen.getByText(new RegExp(t.reasons.app_update))).toBeTruthy();
  });

  it('marks a damaged copy, which can only be deleted', async () => {
    const damaged = { ...copy, file_name: 'safety-1780000001.db', damaged: true };
    answer({ list_safety_copies: [damaged, copy] });
    await renderPage();
    expect(screen.getAllByText(t.copyDamaged)).toHaveLength(1);
    // Only the good one offers the way back.
    click(t.copyRestore);
    fireEvent.click(screen.getByRole('button', { name: t.copyRestoreConfirm }));
    await waitFor(() => expect(argsOf('restore_safety_copy')).toMatchObject({ fileName: copy.file_name }));
  });

  it('says before deleting a damaged copy that it is of no use here', async () => {
    answer({ list_safety_copies: [{ ...copy, damaged: true }] });
    await renderPage();
    click(t.copyDelete);
    const dialog = within(screen.getByRole('dialog', { name: t.copyDelete }));
    expect(dialog.getByText(t.copyDamagedDesc)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: t.copyDelete }));
    await waitFor(() => expect(argsOf('delete_safety_copy')).toEqual({ fileName: copy.file_name }));
  });

  it('does not say that there are no copies while it looks for them', async () => {
    let found: (copies: unknown[]) => void = () => {};
    answer({ list_safety_copies: () => new Promise((resolve) => { found = resolve; }) });
    await renderPage();
    expect(screen.queryByText(t.copiesEmpty)).toBeNull();
    await act(async () => found([]));
    expect(screen.getByText(t.copiesEmpty)).toBeTruthy();
  });
});
