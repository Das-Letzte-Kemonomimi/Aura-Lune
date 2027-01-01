import { useEffect, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure, openExternalUrl } from '../api/ipc';
import { restoreSetting, saveSetting, setSetting } from '../api/settings';
import { fmt } from '../utils/fmt';
import type { Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';
import { useSwitchSetting } from './useSwitchSetting';
import { useVisibleInterval } from './useVisibleInterval';

const DEFAULT_DISCORD_CLIENT_ID = '1563876157387186226';

interface DiscordRpcStatus {
  enabled: boolean;
  connected: boolean;
  client_id: string;
}

/** The services that take listens: switched on and signed in. */
export interface ScrobbleAccounts {
  listenbrainzToken: string | null;
  lastfm: { session_key: string; api_key: string | null; api_secret: string | null } | null;
}

/** The track whose listen each service already got. It is sent again only after a new start. */
export interface SentScrobbles {
  listenbrainz: number | null;
  lastfm: number | null;
}

export const NO_SENT_SCROBBLES: SentScrobbles = { listenbrainz: null, lastfm: null };

export interface UseScrobblerManagerOptions extends Messenger {
  /** Whether the settings page that shows the Discord connection is open. */
  isDiscordStatusShown: boolean;
}

/** Discord Rich Presence: the switch, the application id and the connection. */
function useDiscordPresence({ isDiscordStatusShown, showMessage, loc }: UseScrobblerManagerOptions) {
  const [status, setStatus] = useState<DiscordRpcStatus>({
    enabled: true,
    connected: false,
    client_id: DEFAULT_DISCORD_CLIENT_ID,
  });

  const readStatus = useStableCallback(() =>
    invoke<DiscordRpcStatus>('get_discord_rpc_status')
      .then((next) => setStatus({ ...next, client_id: next.client_id || DEFAULT_DISCORD_CLIENT_ID }))
      .catch(logFailure('Failed to read the Discord status')),
  );
  useEffect(() => {
    void readStatus();
  }, [isDiscordStatusShown, readStatus]);
  useVisibleInterval(() => void readStatus(), 3000, isDiscordStatusShown);

  const handleToggleDiscordRpc = useStableCallback(async (enabled: boolean) => {
    setStatus((prev) => ({ ...prev, enabled }));
    try {
      await invoke('set_discord_rpc_enabled', { enabled });
      showMessage(enabled ? loc.notifications.discordRpcOn : loc.notifications.discordRpcOff);
      await readStatus();
    } catch (e: unknown) {
      console.warn('Error in set_discord_rpc_enabled:', errorMessage(e));
    }
  });

  const handleSaveDiscordClientId = useStableCallback(async (newId: string) => {
    const clientId = newId.trim() || DEFAULT_DISCORD_CLIENT_ID;
    setStatus((prev) => ({ ...prev, client_id: clientId }));
    try {
      await invoke('set_discord_rpc_client_id', { clientId });
      showMessage(loc.notifications.discordAppIdSaved);
    } catch (e: unknown) {
      console.warn('Error in set_discord_rpc_client_id:', errorMessage(e));
    }
  });

  return {
    discordRpcEnabled: status.enabled,
    discordRpcConnected: status.connected,
    discordClientId: status.client_id,
    handleToggleDiscordRpc,
    handleSaveDiscordClientId,
  };
}

function useListenbrainz({ showMessage, loc }: Messenger) {
  const [token, setToken] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isEnabled, handleToggleListenbrainz] = useSwitchSetting('listenbrainz_enabled', {
    fallback: false,
    messages: { on: loc.notifications.listenbrainzOn, off: loc.notifications.listenbrainzOff },
    showMessage,
    loc,
  });
  useEffect(() => {
    void restoreSetting('listenbrainz_token', (saved) => setToken(saved ?? ''));
  }, []);

  const handleTestListenbrainz = useStableCallback(async () => {
    const trimmed = token.trim();
    if (!trimmed) {
      setStatusMsg(loc.settings.listenbrainzInvalid);
      return;
    }
    setIsTesting(true);
    setStatusMsg(null);
    try {
      const userName = await invoke<string>('validate_listenbrainz_token', { token: trimmed });
      setUser(userName);
      setStatusMsg(`${loc.settings.listenbrainzValid}: @${userName}`);
      await setSetting('listenbrainz_token', trimmed);
      showMessage(fmt(loc.notifications.listenBrainzSignedIn, `@${userName}`));
    } catch (err: unknown) {
      setUser(null);
      setStatusMsg(`${loc.settings.listenbrainzInvalid}: ${errorMessage(err)}`);
    } finally {
      setIsTesting(false);
    }
  });

  const handleListenbrainzTokenChange = useStableCallback((next: string) => {
    setToken(next);
    return saveSetting('listenbrainz_token', next);
  });

  return {
    listenbrainzToken: token,
    listenbrainzEnabled: isEnabled,
    listenbrainzUser: user,
    listenbrainzTesting: isTesting,
    listenbrainzStatusMsg: statusMsg,
    handleTestListenbrainz,
    handleToggleListenbrainz,
    handleListenbrainzTokenChange,
  };
}

/** What the last sign-in step led to. The kind is kept with the text, which stays in the language it was made in. */
export interface LastfmStatus {
  kind: 'waiting' | 'ok' | 'error';
  text: string;
}

function useLastfm({ showMessage, loc }: Messenger) {
  const [sessionKey, setSessionKey] = useState('');
  const [username, setUsername] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [status, setStatus] = useState<LastfmStatus | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [customKey, setCustomKey] = useState('');
  const [customSecret, setCustomSecret] = useState('');
  const [isEnabled, handleToggleLastfm] = useSwitchSetting('lastfm_enabled', {
    fallback: false,
    messages: { on: loc.notifications.lastfmOn, off: loc.notifications.lastfmOff },
    showMessage,
    loc,
  });
  useEffect(() => {
    void restoreSetting('lastfm_session_key', (saved) => setSessionKey(saved ?? ''));
    void restoreSetting('lastfm_username', (saved) => setUsername(saved || null));
    void restoreSetting('lastfm_custom_key', (saved) => setCustomKey(saved ?? ''));
    void restoreSetting('lastfm_custom_secret', (saved) => setCustomSecret(saved ?? ''));
  }, []);

  /** The listener's own API account, or `null` for the one built into the app. */
  const apiKey = customKey.trim() || null;
  const apiSecret = customSecret.trim() || null;

  const signIn = async (step: () => Promise<void>) => {
    setIsTesting(true);
    try {
      await step();
    } catch (err: unknown) {
      setStatus({ kind: 'error', text: `${loc.settings.lastfmInvalidSession}: ${errorMessage(err)}` });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnectLastfm = useStableCallback(async () => {
    setStatus(null);
    await signIn(async () => {
      const res = await invoke<{ token: string; auth_url: string }>('lastfm_get_auth_url', { apiKey });
      try {
        await openExternalUrl(res.auth_url);
      } catch (e: unknown) {
        setStatus({ kind: 'error', text: fmt(loc.notifications.openLinkError, errorMessage(e)) });
        return;
      }
      setPendingToken(res.token);
      setStatus({ kind: 'waiting', text: loc.settings.lastfmAuthWaiting });
    });
  });

  const handleConfirmLastfmAuth = useStableCallback(async () => {
    if (!pendingToken) return;
    await signIn(async () => {
      const session = await invoke<{ username: string; session_key: string }>('lastfm_fetch_session', {
        token: pendingToken,
        apiKey,
        apiSecret,
      });
      setSessionKey(session.session_key);
      setUsername(session.username);
      setPendingToken(null);
      setStatus({ kind: 'ok', text: `${loc.settings.lastfmConnectedAs}: @${session.username}` });
      await setSetting('lastfm_session_key', session.session_key);
      await setSetting('lastfm_username', session.username);
      showMessage(fmt(loc.notifications.lastfmLoginSuccess, session.username));
    });
  });

  const handleValidateLastfmSession = useStableCallback(async () => {
    const trimmed = sessionKey.trim();
    if (!trimmed) return;
    await signIn(async () => {
      const user = await invoke<string>('lastfm_validate_session', { sessionKey: trimmed, apiKey, apiSecret });
      setUsername(user);
      setStatus({ kind: 'ok', text: `${loc.settings.lastfmConnectedAs}: @${user}` });
      await setSetting('lastfm_username', user);
      showMessage(fmt(loc.notifications.lastfmConnected, user));
    });
  });

  const handleDisconnectLastfm = useStableCallback(async () => {
    setSessionKey('');
    setUsername(null);
    setPendingToken(null);
    setStatus(null);
    try {
      await setSetting('lastfm_session_key', '');
      await setSetting('lastfm_username', '');
      showMessage(loc.notifications.lastfmDisconnected);
    } catch (e: unknown) {
      console.warn('Error clearing Last.fm session:', errorMessage(e));
    }
  });

  const handleManualLastfmSessionKeyChange = useStableCallback((key: string) => {
    setSessionKey(key);
    return saveSetting('lastfm_session_key', key);
  });

  const handleSaveLastfmCustomKeys = useStableCallback(async (key: string, secret: string) => {
    setCustomKey(key);
    setCustomSecret(secret);
    await saveSetting('lastfm_custom_key', key);
    await saveSetting('lastfm_custom_secret', secret);
  });

  return {
    lastfmSessionKey: sessionKey,
    lastfmUsername: username,
    lastfmEnabled: isEnabled,
    lastfmTesting: isTesting,
    lastfmStatus: status,
    lastfmPendingToken: pendingToken,
    lastfmCustomKey: customKey,
    lastfmCustomSecret: customSecret,
    handleConnectLastfm,
    handleConfirmLastfmAuth,
    handleDisconnectLastfm,
    handleManualLastfmSessionKeyChange,
    handleValidateLastfmSession,
    handleToggleLastfm,
    handleSaveLastfmCustomKeys,
  };
}

/** The services that are told what plays: Discord, ListenBrainz and Last.fm. */
export function useScrobblerManager(options: UseScrobblerManagerOptions) {
  const discord = useDiscordPresence(options);
  const listenbrainz = useListenbrainz(options);
  const lastfm = useLastfm(options);

  const { listenbrainzEnabled, listenbrainzToken } = listenbrainz;
  const { lastfmEnabled, lastfmSessionKey, lastfmCustomKey, lastfmCustomSecret } = lastfm;
  const scrobbleAccounts = useMemo<ScrobbleAccounts>(
    () => ({
      listenbrainzToken: listenbrainzEnabled && listenbrainzToken ? listenbrainzToken : null,
      lastfm:
        lastfmEnabled && lastfmSessionKey
          ? {
              session_key: lastfmSessionKey,
              api_key: lastfmCustomKey.trim() || null,
              api_secret: lastfmCustomSecret.trim() || null,
            }
          : null,
    }),
    [listenbrainzEnabled, listenbrainzToken, lastfmEnabled, lastfmSessionKey, lastfmCustomKey, lastfmCustomSecret],
  );
  // A ref, because several statuses can arrive before React applies a new state.
  const sentScrobblesRef = useRef(NO_SENT_SCROBBLES);

  return { ...discord, ...listenbrainz, ...lastfm, scrobbleAccounts, sentScrobblesRef };
}
