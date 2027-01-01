import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import { fmt } from '../utils/fmt';
import { useScrobblerManager } from './useScrobblerManager';

const loc = getTranslations('en');
const AUTH_URL = 'https://www.last.fm/api/auth/?api_key=key&token=token-1';

let openLink: () => Promise<void>;

async function connect() {
  const { result } = renderHook(() =>
    useScrobblerManager({ isDiscordStatusShown: false, showMessage: vi.fn(), loc }),
  );
  await act(() => result.current.handleConnectLastfm());
  return result.current;
}

describe('testing the Last.fm session', () => {
  it('reports success as such', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'lastfm_validate_session' ? 'ana' : null));
    const { result } = renderHook(() =>
      useScrobblerManager({ isDiscordStatusShown: false, showMessage: vi.fn(), loc }),
    );
    await act(() => result.current.handleManualLastfmSessionKeyChange('key'));
    await act(() => result.current.handleValidateLastfmSession());
    expect(result.current.lastfmStatus).toEqual({ kind: 'ok', text: `${loc.settings.lastfmConnectedAs}: @ana` });
  });
});

describe('connecting Last.fm', () => {
  beforeEach(() => {
    openLink = async () => {};
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'lastfm_get_auth_url') return { token: 'token-1', auth_url: AUTH_URL };
      if (cmd === 'open_external_url') return openLink();
      return null;
    });
  });

  it('opens the approval page in the system browser and waits for it', async () => {
    const manager = await connect();

    expect(invokeMock).toHaveBeenCalledWith('open_external_url', { url: AUTH_URL });
    expect(manager.lastfmPendingToken).toBe('token-1');
    expect(manager.lastfmStatus).toEqual({ kind: 'waiting', text: loc.settings.lastfmAuthWaiting });
  });

  it('says so when the browser does not open, and lets the listener try again', async () => {
    openLink = () => Promise.reject(new Error('no browser'));
    const manager = await connect();

    expect(manager.lastfmStatus).toEqual({ kind: 'error', text: fmt(loc.notifications.openLinkError, 'no browser') });
    expect(manager.lastfmPendingToken).toBeNull();
    expect(manager.lastfmTesting).toBe(false);
  });
});
