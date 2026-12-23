import { afterEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import { getSetting, setSetting, STARTUP_SNAPSHOT_MS } from './settings';

/** A backend that holds `stored` and counts the calls per command. */
function backend(stored: Record<string, string>) {
  invokeMock.mockImplementation((cmd: string, args?: { key: string; value: string }) => {
    if (cmd === 'get_all_app_settings') return Promise.resolve({ ...stored });
    if (cmd === 'get_app_setting') return Promise.resolve(stored[args?.key ?? ''] ?? null);
    if (cmd === 'set_app_setting' && args) stored[args.key] = args.value;
    return Promise.resolve(undefined);
  });
  return (cmd: string) => invokeMock.mock.calls.filter(([name]) => name === cmd).length;
}

describe('getSetting', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers all startup reads from one request', async () => {
    const calls = backend({ app_language: 'pl', preamp_db: '-3' });

    const values = await Promise.all([
      getSetting('app_language'),
      getSetting('preamp_db'),
      getSetting('preamp_db'),
      getSetting('bass_boost'),
    ]);

    expect(values).toEqual(['pl', '-3', '-3', null]);
    expect(calls('get_all_app_settings')).toBe(1);
    expect(calls('get_app_setting')).toBe(0);
  });

  it('returns a value written while the snapshot is still loading', async () => {
    backend({ app_language: 'en' });

    const read = getSetting('app_language');
    await setSetting('app_language', 'pl');

    expect(await read).toBe('pl');
    expect(await getSetting('app_language')).toBe('pl');
  });

  it('forgets a write that failed', async () => {
    backend({ app_language: 'en' });
    await getSetting('app_language');
    invokeMock.mockRejectedValueOnce(new Error('disk full'));

    await expect(setSetting('app_language', 'pl')).rejects.toThrow('disk full');

    expect(await getSetting('app_language')).toBe('en');
  });

  it('asks the backend again once the app has started', async () => {
    vi.useFakeTimers();
    const stored: Record<string, string> = { update_last_checked: '1' };
    backend(stored);
    expect(await getSetting('update_last_checked')).toBe('1');

    stored.update_last_checked = '2';
    vi.advanceTimersByTime(STARTUP_SNAPSHOT_MS);

    expect(await getSetting('update_last_checked')).toBe('2');
  });

  it('reads settings one by one when the snapshot fails', async () => {
    const calls = backend({ app_language: 'pl' });
    invokeMock.mockRejectedValueOnce(new Error('busy'));

    expect(await getSetting('app_language')).toBe('pl');
    expect(calls('get_app_setting')).toBe(1);
  });
});
