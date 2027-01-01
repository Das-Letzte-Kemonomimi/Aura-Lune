import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { DOWNLOADS_WINDOW_ACTIONS } from './downloadsWindowActions';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const commands = () => invokeMock.mock.calls.map(([command]) => command);

describe('the playback actions of the downloads window', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('plays only after the file loaded', async () => {
    let loaded = (_isCurrent: boolean) => {};
    invokeMock.mockImplementationOnce(() => new Promise<boolean>((resolve) => { loaded = resolve; }));
    DOWNLOADS_WINDOW_ACTIONS.onPlayPath?.('/m/a.opus');
    await settle();
    expect(invokeMock).toHaveBeenCalledWith('load_file', { path: '/m/a.opus' });
    expect(commands()).not.toContain('play');

    loaded(true);
    await settle();
    expect(commands()).toEqual(['load_file', 'play']);
  });

  it('leaves a file alone that was opened after this one', async () => {
    invokeMock.mockResolvedValueOnce(false);
    DOWNLOADS_WINDOW_ACTIONS.onPlayPath?.('/m/a.opus');
    await settle();
    expect(commands()).toEqual(['load_file']);
  });

  it('a failed load does not call play or reject', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    invokeMock.mockRejectedValueOnce({ code: 'io', message: 'Gone' });
    DOWNLOADS_WINDOW_ACTIONS.onPlayPath?.('/m/a.opus');
    await settle();
    expect(commands()).toEqual(['load_file']);
    expect(warn).toHaveBeenCalledWith(expect.any(String), 'Gone');
  });
});
