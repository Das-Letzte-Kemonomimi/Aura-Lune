import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { useFilePlayback } from './useFilePlayback';

const PATH = '/music/first.flac';

function renderFilePlayback() {
  const options = {
    albums: [],
    trackDirectCover: null,
    setFilePath: vi.fn(),
    setActiveTrackId: vi.fn(),
    setStatus: vi.fn(),
    desktopNotificationsEnabled: true,
    albumPlaybackMode: 'single' as const,
    refreshQueue: vi.fn().mockResolvedValue(undefined),
    handleSeek: vi.fn().mockResolvedValue(undefined),
    handleScanPaths: vi.fn().mockResolvedValue(true),
    showMessage: vi.fn(),
    loc: getTranslations('en'),
  };
  const { result } = renderHook(() => useFilePlayback(options));
  return { result, options };
}

const commands = () => invokeMock.mock.calls.map(([command]) => command);

/** `load_file` answers `loaded`, or fails with it when it is an error. */
function answerLoad(loaded: unknown) {
  invokeMock.mockImplementation(async (command: string) => {
    if (command === 'pick_files') return [PATH];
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
    expect(commands()).not.toContain('update_mpris_metadata');
    expect(options.handleSeek).not.toHaveBeenCalled();
    expect(options.setStatus).not.toHaveBeenCalled();
    const { fileLoaded } = options.loc.notifications;
    expect(options.showMessage).not.toHaveBeenCalledWith(fileLoaded.replace('{0}', PATH));
    expect(options.showMessage).not.toHaveBeenCalledWith(expect.anything(), true);
  });

  it('shows only the error when a picked file cannot be loaded', async () => {
    answerLoad(new Error('gone'));
    const { result, options } = renderFilePlayback();
    await act(() => result.current.handlePickFiles());

    expect(options.showMessage).toHaveBeenLastCalledWith(expect.stringContaining('gone'), true);
    expect(commands().at(-1)).toBe('load_file');
  });

  it('names a file to the desktop only once it is loaded', async () => {
    answerLoad(true);
    const { result } = renderFilePlayback();
    await act(() => result.current.handleLoadFile(PATH));

    expect(invokeMock).toHaveBeenCalledWith('update_mpris_metadata', expect.objectContaining({ title: 'first.flac' }));
    expect(commands().indexOf('update_mpris_metadata')).toBeGreaterThan(commands().indexOf('load_file'));
  });
});
