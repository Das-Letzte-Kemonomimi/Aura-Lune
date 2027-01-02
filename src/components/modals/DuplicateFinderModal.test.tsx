import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { DuplicateFile, DuplicateGroup, DuplicateMergeSummary } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { DuplicateFinderModal } from './DuplicateFinderModal';

const { listeners } = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    listeners.set(name, callback);
    return () => {};
  }),
}));

const loc = getTranslations('en');
const t = loc.duplicateFinder;

const file = (id: number, path: string, format = 'FLAC'): DuplicateFile => ({
  id,
  path,
  album: 'Album',
  duration_ms: 200_000,
  format,
  sample_rate: 44_100,
  bit_depth: null,
  file_size: 1024,
});

const same = (title: string, id: number): DuplicateGroup => ({
  kind: 'identical',
  title,
  artist: 'Artist',
  files: [file(id, `/music/${title}.flac`), file(id + 1, `/downloads/${title}.flac`)],
});

const versions: DuplicateGroup = {
  kind: 'versions',
  title: 'Mixed',
  artist: 'Artist',
  files: [file(91, '/music/mixed.flac'), file(92, '/music/mixed.mp3', 'MP3')],
};

/** What the backend answers; a test changes it. */
const backend = {
  groups: [] as DuplicateGroup[],
  merge: async (): Promise<DuplicateMergeSummary> => ({ merged: [], skipped: [], cancelled: false }),
};
const writeText = vi.fn(async (_text: string) => {});

beforeEach(() => {
  listeners.clear();
  writeText.mockClear();
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  backend.groups = [same('One', 1), same('Two', 3), versions];
  backend.merge = async () => ({ merged: [], skipped: [], cancelled: false });
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'find_duplicate_tracks') return backend.groups;
    if (cmd === 'merge_duplicate_tracks') return backend.merge();
    if (cmd === 'list_library_folders') return [];
    if (cmd === 'pick_folder') return '/downloads';
    return undefined;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  const onPlayTrack = vi.fn();
  render(<DuplicateFinderModal onClose={vi.fn()} onPlayTrack={onPlayTrack} currentLang="en" />);
  await waitFor(() => expect(screen.queryByText(t.scanning)).toBeNull());
  return { onPlayTrack };
}

const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });
const songTick = (title: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: fmt(t.selectSong, title, 'Artist') });
const selectAll = () => screen.getByRole<HTMLInputElement>('checkbox', { name: t.selectAll });
const calls = (command: string) => invokeMock.mock.calls.filter(([name]) => name === command);

/** Presses "Merge copies" and confirms it. */
async function merge() {
  fireEvent.click(screen.getByRole('button', { name: t.merge }));
  const question = screen.getByRole('dialog', { name: t.merge });
  await act(async () => {
    fireEvent.click(within(question).getByRole('button', { name: t.merge }));
  });
}

describe('DuplicateFinderModal', () => {
  it('merges the identical copies that are ticked in advance, and looks again once', async () => {
    await open();
    expect(songTick('One').checked).toBe(true);
    fireEvent.click(songTick('Two'));
    backend.merge = async () => {
      backend.groups = [same('Two', 3), versions];
      return { merged: [2], skipped: [], cancelled: false };
    };
    await merge();

    expect(calls('merge_duplicate_tracks')).toEqual([
      ['merge_duplicate_tracks', { songs: [{ keeper_id: 1, dup_ids: [2] }] }],
    ]);
    expect(calls('find_duplicate_tracks')).toHaveLength(2);
    expect(await screen.findByText(fmt(t.merged, 1))).toBeTruthy();
    expect(screen.queryByText('/music/One.flac')).toBeNull();
    expect(songTick('Two').checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: t.copyMerged }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/downloads/One.flac'));
  });

  it('leaves other versions unticked until they are selected', async () => {
    await open();
    fireEvent.click(tab(t.kinds.versions));
    expect(songTick('Mixed').checked).toBe(false);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t.merge }).disabled).toBe(true);
    fireEvent.click(selectAll());
    expect(songTick('Mixed').checked).toBe(true);
    await merge();
    expect(calls('merge_duplicate_tracks')[0][1]).toEqual({ songs: [{ keeper_id: 91, dup_ids: [92] }] });
  });

  it('keeps the file picked for a song, and the files of a chosen folder', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: t.keepThis })[0]);
    fireEvent.click(screen.getByRole('button', { name: t.copyExtras }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('/music/One.flac\n/downloads/Two.flac'));

    fireEvent.click(screen.getByRole('combobox', { name: t.keepLabel }));
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: t.keepChoose }));
    });
    fireEvent.click(screen.getByRole('button', { name: t.copyExtras }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('/music/One.flac\n/music/Two.flac'));
  });

  it('selects only the songs that match the search', async () => {
    await open();
    fireEvent.click(selectAll());
    expect(songTick('One').checked).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: t.search }), { target: { value: 'two' } });
    await waitFor(() => expect(screen.queryByText('/music/One.flac')).toBeNull());
    fireEvent.click(selectAll());
    fireEvent.click(screen.getByRole('button', { name: loc.common.clear }));
    await waitFor(() => expect(songTick('One').checked).toBe(false));
    expect(songTick('Two').checked).toBe(true);
  });

  it('shows how far the merge is and stops it', async () => {
    await open();
    let finish: (summary: DuplicateMergeSummary) => void = () => {};
    backend.merge = () => new Promise((resolve) => (finish = resolve));
    await merge();
    act(() =>
      listeners.get('auralune://library-refresh-progress')?.({
        payload: { running: true, phase: 'merging-duplicates', processed: 1, total: 4 },
      }),
    );
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(songTick('One').disabled).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t.stop }));
    });
    expect(calls('cancel_library_job')).toHaveLength(1);
    await act(async () => finish({ merged: [2], skipped: [3], cancelled: true }));
    expect(await screen.findByText(t.stopped)).toBeTruthy();
    expect(screen.getByText(fmt(t.skipped, 1))).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('says why a merge or a search failed, and lets the listener try again', async () => {
    await open();
    backend.merge = async () => {
      throw { code: 'validation', message: 'busy' };
    };
    await merge();
    expect(screen.getByRole('alert').textContent).toContain(fmt(t.mergeError, 'busy'));
    expect(songTick('One').disabled).toBe(false);
    cleanup();

    invokeMock.mockRejectedValue({ code: 'storage', message: 'locked' });
    await open();
    expect(screen.getByRole('alert').textContent).toContain(fmt(t.searchError, 'locked'));
    invokeMock.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: t.refresh }));
    expect(await screen.findByText(t.noDuplicates)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders only the lines in view of ten thousand songs, and merges all of them', async () => {
    backend.groups = Array.from({ length: 10_000 }, (_, index) => same(`Song ${index}`, index * 2 + 1));
    await open();
    expect(screen.getAllByRole('checkbox').length).toBeLessThan(40);
    expect(screen.getByText(fmt(t.selection, '10,000', '10,000', '9.8 MB'))).toBeTruthy();
    await merge();
    expect(calls('merge_duplicate_tracks')[0][1].songs).toHaveLength(10_000);
  });

  it('plays a file and shows it in its folder', async () => {
    const { onPlayTrack } = await open();
    fireEvent.click(screen.getAllByRole('button', { name: t.playFile })[1]);
    expect(onPlayTrack).toHaveBeenCalledWith('/downloads/One.flac');
    fireEvent.click(screen.getAllByRole('button', { name: t.showInFolder })[0]);
    expect(invokeMock).toHaveBeenCalledWith('open_containing_folder', { filePath: '/music/One.flac' });
  });
});
