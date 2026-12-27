import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { QueueItem } from '../../types/queue';
import { useFilePlayback } from './useFilePlayback';

const PATH = '/music/first.flac';
/** What the host answers for `PATH`, which is not in the library. */
const ITEM: QueueItem = {
  id: 'file-1',
  track_id: null,
  uri: PATH,
  title: 'Tagged title',
  artist: 'Tagged artist',
  album: null,
  duration_ms: 0,
};

function renderFilePlayback(albumPlaybackMode: 'single' | 'replace' | 'append' = 'single') {
  const takeBack = vi.fn().mockResolvedValue(undefined);
  const options = {
    beginStart: () => takeBack,
    setFilePath: vi.fn(),
    setActiveTrackId: vi.fn(),
    setStatus: vi.fn(),
    desktopNotificationsEnabled: true,
    albumPlaybackMode,
    refreshQueue: vi.fn().mockResolvedValue(undefined),
    handleSeek: vi.fn().mockResolvedValue(undefined),
    handleScanPaths: vi.fn().mockResolvedValue(true),
    showMessage: vi.fn(),
    loc: getTranslations('en'),
  };
  const { result } = renderHook(() => useFilePlayback(options));
  return { result, options, takeBack };
}

const commands = () => invokeMock.mock.calls.map(([command]) => command);

/** `load_file` answers `loaded`, or fails with it when it is an error. */
function answerLoad(loaded: unknown) {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'pick_files') return [PATH];
    if (command === 'describe_files') return [ITEM];
    if (command !== 'load_file') return undefined;
    if (loaded instanceof Error) throw loaded;
    return loaded;
  });
}

describe('opening a file in single mode', () => {
  const ways = [
    ['played by its path', (hook: ReturnType<typeof useFilePlayback>) => hook.handleLoadAndPlay(PATH, 5000)],
    ['picked', (hook: ReturnType<typeof useFilePlayback>) => hook.handlePickFiles()],
    ['dropped', (hook: ReturnType<typeof useFilePlayback>) => hook.handleDropPaths([PATH])],
  ] as const;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it.each(ways)('plays a file that was %s', async (_way, open) => {
    answerLoad(true);
    const { result, options } = renderFilePlayback();
    await act(() => open(result.current));

    expect(commands().indexOf('play')).toBeGreaterThan(commands().indexOf('load_file'));
    expect(options.showMessage).not.toHaveBeenCalledWith(expect.anything(), true);
  });

  it.each(ways)('goes no further when a later file overtook one that was %s', async (_way, open) => {
    answerLoad(false);
    const { result, options } = renderFilePlayback();
    await act(() => open(result.current));

    expect(commands().at(-1)).toBe('load_file');
    expect(options.handleSeek).not.toHaveBeenCalled();
    expect(options.setStatus).not.toHaveBeenCalled();
    const { fileLoaded } = options.loc.notifications;
    expect(options.showMessage).not.toHaveBeenCalledWith(fileLoaded.replace('{0}', PATH));
    expect(options.showMessage).not.toHaveBeenCalledWith(expect.anything(), true);
  });

  it.each(ways)('gives the active track back when a file that was %s is refused or fails', async (_way, open) => {
    for (const answer of [false, new Error('gone')]) {
      answerLoad(answer);
      const { result, takeBack } = renderFilePlayback();
      await act(() => open(result.current));
      expect(takeBack).toHaveBeenCalledTimes(1);
    }
  });

  it('asks to load a file before its tags are read, so that a slow one cannot overtake a later one', async () => {
    let describe: (items: QueueItem[]) => void = () => {};
    invokeMock.mockImplementation((command: string) => {
      if (command === 'describe_files') return new Promise((resolve) => { describe = resolve; });
      return Promise.resolve(command === 'load_file' ? false : undefined);
    });
    const { result, options } = renderFilePlayback();
    await act(async () => {
      const opened = result.current.handleLoadAndPlay(PATH);
      await Promise.resolve();
      expect(commands()).toContain('load_file');
      await opened;
      describe([ITEM]);
    });

    expect(commands()).not.toContain('play');
    expect(options.setActiveTrackId).not.toHaveBeenCalled();
  });

  it('shows only the error when a picked file cannot be loaded', async () => {
    answerLoad(new Error('gone'));
    const { result, options } = renderFilePlayback();
    await act(() => result.current.handlePickFiles());

    expect(options.showMessage).toHaveBeenLastCalledWith(expect.stringContaining('gone'), true);
    expect(commands().at(-1)).toBe('load_file');
  });
});

describe('files from outside the library', () => {
  const ways = [
    ['picked', (hook: ReturnType<typeof useFilePlayback>) => hook.handlePickFiles()],
    ['dropped', (hook: ReturnType<typeof useFilePlayback>) => hook.handleDropPaths([PATH])],
  ] as const;

  it.each(ways)('queues a file that was %s with the title and artist of its tags', async (_way, open) => {
    answerLoad(true);
    const { result } = renderFilePlayback('replace');
    await act(() => open(result.current));

    expect(invokeMock).toHaveBeenCalledWith('describe_files', { paths: [PATH] });
    expect(invokeMock).toHaveBeenCalledWith('set_queue', { items: [ITEM], startIndex: 0 });
  });

  it.each(ways)('appends a file that was %s with the title and artist of its tags', async (_way, open) => {
    answerLoad(true);
    const { result } = renderFilePlayback('append');
    await act(() => open(result.current));

    expect(invokeMock).toHaveBeenCalledWith('extend_and_play_queue', { items: [ITEM], offset: 0 });
  });
});
