import { useState, useEffect, useCallback, useRef } from 'react';
import { errorMessage, invoke, openExternalUrl } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { useVisibleInterval } from './useVisibleInterval';

export interface UseScrobblerManagerOptions {
  /** Whether the settings page that shows the Discord connection is open. */
  isDiscordStatusShown: boolean;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useScrobblerManager({
  isDiscordStatusShown,
  showMessage,
  loc,
}: UseScrobblerManagerOptions) {
  // 1. Discord RPC State
  const [discordRpcEnabled, setDiscordRpcEnabled] = useState<boolean>(true);
  const [discordRpcConnected, setDiscordRpcConnected] = useState<boolean>(false);
  const [discordClientId, setDiscordClientId] = useState<string>('1563876157387186226');
  const [isEditingDiscordClientId, setIsEditingDiscordClientId] = useState<boolean>(false);
  const isEditingDiscordClientIdRef = useRef(isEditingDiscordClientId);
  useEffect(() => {
    isEditingDiscordClientIdRef.current = isEditingDiscordClientId;
  }, [isEditingDiscordClientId]);

  const handleToggleDiscordRpc = useCallback(async (enabled: boolean) => {
    setDiscordRpcEnabled(enabled);
    try {
      await invoke('set_discord_rpc_enabled', { enabled });
      showMessage(
        enabled
          ? loc.notifications.discordRpcOn
          : loc.notifications.discordRpcOff
      );
      const st = await invoke<{ enabled: boolean; connected: boolean; client_id: string }>('get_discord_rpc_status');
      if (st) {
        setDiscordRpcConnected(st.connected);
      }
    } catch (e: unknown) {
      console.warn('Error in set_discord_rpc_enabled:', errorMessage(e));
    }
  }, [loc.notifications.discordRpcOff, loc.notifications.discordRpcOn, showMessage]);

  const handleSaveDiscordClientId = useCallback(async (newId: string) => {
    const finalId = newId.trim() || '1563876157387186226';
    setDiscordClientId(finalId);
    setIsEditingDiscordClientId(false);
    try {
      await invoke('set_discord_rpc_client_id', { clientId: finalId });
      showMessage('Updated the Discord Application ID');
    } catch (e: unknown) {
      console.warn('Error in set_discord_rpc_client_id:', errorMessage(e));
    }
  }, [showMessage]);

  useEffect(() => {
    invoke<{ enabled: boolean; connected: boolean; client_id: string }>('get_discord_rpc_status')
      .then((st) => {
        if (st) {
          setDiscordRpcEnabled(st.enabled);
          setDiscordRpcConnected(st.connected);
          const cid = st.client_id || '1563876157387186226';
          setDiscordClientId(cid);
        }
      })
      .catch((e: unknown) => console.warn('Error reading get_discord_rpc_status:', errorMessage(e)));

    getSetting('listenbrainz_token')
      .then((val) => {
        if (val) setListenbrainzToken(val);
      })
      .catch((e: unknown) => console.warn('Error reading listenbrainz_token:', errorMessage(e)));

    getSetting('listenbrainz_enabled')
      .then((val) => {
        if (val !== null && val !== undefined) setListenbrainzEnabled(val === 'true');
      })
      .catch((e: unknown) => console.warn('Error reading listenbrainz_enabled:', errorMessage(e)));

    getSetting('lastfm_session_key')
      .then((val) => {
        if (val) setLastfmSessionKey(val);
      })
      .catch((e: unknown) => console.warn('Error reading lastfm_session_key:', errorMessage(e)));

    getSetting('lastfm_username')
      .then((val) => {
        if (val) setLastfmUsername(val);
      })
      .catch((e: unknown) => console.warn('Error reading lastfm_username:', errorMessage(e)));

    getSetting('lastfm_enabled')
      .then((val) => {
        if (val !== null && val !== undefined) setLastfmEnabled(val === 'true');
      })
      .catch((e: unknown) => console.warn('Error reading lastfm_enabled:', errorMessage(e)));

    getSetting('lastfm_custom_key')
      .then((val) => {
        if (val) setLastfmCustomKey(val);
      })
      .catch((e: unknown) => console.warn('Error reading lastfm_custom_key:', errorMessage(e)));

    getSetting('lastfm_custom_secret')
      .then((val) => {
        if (val) setLastfmCustomSecret(val);
      })
      .catch((e: unknown) => console.warn('Error reading lastfm_custom_secret:', errorMessage(e)));
  }, []);

  const pollDiscordStatus = useCallback(() => {
    invoke<{ enabled: boolean; connected: boolean; client_id: string }>('get_discord_rpc_status')
      .then((st) => {
        if (st) {
          setDiscordRpcEnabled(st.enabled);
          setDiscordRpcConnected(st.connected);
          if (!isEditingDiscordClientIdRef.current) {
            setDiscordClientId(st.client_id || '1563876157387186226');
          }
        }
      })
      .catch((e: unknown) => console.warn('Failed to poll Discord RPC status:', errorMessage(e)));
  }, []);
  useEffect(() => {
    if (isDiscordStatusShown) pollDiscordStatus();
  }, [isDiscordStatusShown, pollDiscordStatus]);
  useVisibleInterval(pollDiscordStatus, 3000, isDiscordStatusShown);

  // 2. ListenBrainz Scrobbler State
  const [listenbrainzToken, setListenbrainzToken] = useState<string>('');
  const [listenbrainzEnabled, setListenbrainzEnabled] = useState<boolean>(false);
  const [listenbrainzUser, setListenbrainzUser] = useState<string | null>(null);
  const [listenbrainzTesting, setListenbrainzTesting] = useState<boolean>(false);
  const [listenbrainzStatusMsg, setListenbrainzStatusMsg] = useState<string | null>(null);
  const [scrobbledTrackId, setScrobbledTrackId] = useState<number | null>(null);

  const handleTestListenbrainz = useCallback(async () => {
    if (!listenbrainzToken.trim()) {
      setListenbrainzStatusMsg(loc.settings.listenbrainzInvalid);
      return;
    }
    setListenbrainzTesting(true);
    setListenbrainzStatusMsg(null);
    try {
      const userName = await invoke<string>('validate_listenbrainz_token', { token: listenbrainzToken.trim() });
      setListenbrainzUser(userName);
      setListenbrainzStatusMsg(`${loc.settings.listenbrainzValid}: @${userName}`);
      await setSetting('listenbrainz_token', listenbrainzToken.trim());
      showMessage(`ListenBrainz: logged in as @${userName}`);
    } catch (err: unknown) {
      setListenbrainzUser(null);
      setListenbrainzStatusMsg(`${loc.settings.listenbrainzInvalid}: ${errorMessage(err)}`);
    } finally {
      setListenbrainzTesting(false);
    }
  }, [listenbrainzToken, loc.settings.listenbrainzInvalid, loc.settings.listenbrainzValid, showMessage]);

  const handleToggleListenbrainz = useCallback(async (enabled: boolean) => {
    setListenbrainzEnabled(enabled);
    try {
      await setSetting('listenbrainz_enabled', enabled ? 'true' : 'false');
      showMessage(
        enabled
          ? loc.notifications.listenbrainzOn
          : loc.notifications.listenbrainzOff
      );
    } catch (e: unknown) {
      console.warn('Error saving listenbrainz_enabled:', errorMessage(e));
    }
  }, [loc.notifications.listenbrainzOff, loc.notifications.listenbrainzOn, showMessage]);

  const handleListenbrainzTokenChange = useCallback(async (token: string) => {
    setListenbrainzToken(token);
    try {
      await setSetting('listenbrainz_token', token);
    } catch (e: unknown) {
      console.warn('Error saving listenbrainz_token:', errorMessage(e));
    }
  }, []);

  // 3. Last.fm Scrobbler State
  const [lastfmSessionKey, setLastfmSessionKey] = useState<string>('');
  const [lastfmUsername, setLastfmUsername] = useState<string | null>(null);
  const [lastfmEnabled, setLastfmEnabled] = useState<boolean>(false);
  const [lastfmTesting, setLastfmTesting] = useState<boolean>(false);
  const [lastfmStatusMsg, setLastfmStatusMsg] = useState<string | null>(null);
  const [lastfmPendingToken, setLastfmPendingToken] = useState<string | null>(null);
  const [lastfmCustomKey, setLastfmCustomKey] = useState<string>('');
  const [lastfmCustomSecret, setLastfmCustomSecret] = useState<string>('');
  const [lastfmScrobbledTrackId, setLastfmScrobbledTrackId] = useState<number | null>(null);

  const handleConnectLastfm = useCallback(async () => {
    setLastfmTesting(true);
    setLastfmStatusMsg(null);
    try {
      const res = await invoke<{ token: string; auth_url: string }>('lastfm_get_auth_url', {
        apiKey: lastfmCustomKey.trim() || null,
      });
      try {
        await openExternalUrl(res.auth_url);
      } catch (e: unknown) {
        setLastfmStatusMsg(fmt(loc.notifications.openLinkError, errorMessage(e)));
        return;
      }
      setLastfmPendingToken(res.token);
      setLastfmStatusMsg(loc.settings.lastfmAuthWaiting);
    } catch (err: unknown) {
      setLastfmStatusMsg(`${loc.settings.lastfmInvalidSession}: ${errorMessage(err)}`);
    } finally {
      setLastfmTesting(false);
    }
  }, [lastfmCustomKey, loc.notifications.openLinkError, loc.settings.lastfmAuthWaiting, loc.settings.lastfmInvalidSession]);

  const handleConfirmLastfmAuth = useCallback(async () => {
    if (!lastfmPendingToken) return;
    setLastfmTesting(true);
    try {
      const session = await invoke<{ username: string; session_key: string }>('lastfm_fetch_session', {
        token: lastfmPendingToken,
        apiKey: lastfmCustomKey.trim() || null,
        apiSecret: lastfmCustomSecret.trim() || null,
      });
      setLastfmSessionKey(session.session_key);
      setLastfmUsername(session.username);
      setLastfmPendingToken(null);
      setLastfmStatusMsg(`${loc.settings.lastfmConnectedAs}: @${session.username}`);
      await setSetting('lastfm_session_key', session.session_key);
      await setSetting('lastfm_username', session.username);
      showMessage(fmt(loc.notifications.lastfmLoginSuccess, session.username));
    } catch (err: unknown) {
      setLastfmStatusMsg(`${loc.settings.lastfmInvalidSession}: ${errorMessage(err)}`);
    } finally {
      setLastfmTesting(false);
    }
  }, [lastfmCustomKey, lastfmCustomSecret, lastfmPendingToken, loc.notifications.lastfmLoginSuccess, loc.settings.lastfmConnectedAs, loc.settings.lastfmInvalidSession, showMessage]);

  const handleDisconnectLastfm = useCallback(async () => {
    setLastfmSessionKey('');
    setLastfmUsername(null);
    setLastfmPendingToken(null);
    setLastfmStatusMsg(null);
    try {
      await setSetting('lastfm_session_key', '');
      await setSetting('lastfm_username', '');
      showMessage(loc.notifications.lastfmDisconnected);
    } catch (e: unknown) {
      console.warn('Error clearing Last.fm session:', errorMessage(e));
    }
  }, [loc.notifications.lastfmDisconnected, showMessage]);

  const handleManualLastfmSessionKeyChange = useCallback(async (key: string) => {
    setLastfmSessionKey(key);
    try {
      await setSetting('lastfm_session_key', key);
    } catch (e: unknown) {
      console.warn('Error saving lastfm_session_key:', errorMessage(e));
    }
  }, []);

  const handleValidateLastfmSession = useCallback(async () => {
    if (!lastfmSessionKey.trim()) return;
    setLastfmTesting(true);
    try {
      const user = await invoke<string>('lastfm_validate_session', {
        sessionKey: lastfmSessionKey.trim(),
        apiKey: lastfmCustomKey.trim() || null,
        apiSecret: lastfmCustomSecret.trim() || null,
      });
      setLastfmUsername(user);
      setLastfmStatusMsg(`${loc.settings.lastfmConnectedAs}: @${user}`);
      await setSetting('lastfm_username', user);
      showMessage(fmt(loc.notifications.lastfmConnected, user));
    } catch (err: unknown) {
      setLastfmStatusMsg(`${loc.settings.lastfmInvalidSession}: ${errorMessage(err)}`);
    } finally {
      setLastfmTesting(false);
    }
  }, [lastfmCustomKey, lastfmCustomSecret, lastfmSessionKey, loc.notifications.lastfmConnected, loc.settings.lastfmConnectedAs, loc.settings.lastfmInvalidSession, showMessage]);

  const handleToggleLastfm = useCallback(async (enabled: boolean) => {
    setLastfmEnabled(enabled);
    try {
      await setSetting('lastfm_enabled', enabled ? 'true' : 'false');
      showMessage(
        enabled
          ? loc.notifications.lastfmOn
          : loc.notifications.lastfmOff
      );
    } catch (e: unknown) {
      console.warn('Error saving lastfm_enabled:', errorMessage(e));
    }
  }, [loc.notifications.lastfmOff, loc.notifications.lastfmOn, showMessage]);

  const handleSaveLastfmCustomKeys = useCallback(async (key: string, secret: string) => {
    setLastfmCustomKey(key);
    setLastfmCustomSecret(secret);
    try {
      await setSetting('lastfm_custom_key', key);
      await setSetting('lastfm_custom_secret', secret);
    } catch (e: unknown) {
      console.warn('Error saving Last.fm custom keys:', errorMessage(e));
    }
  }, []);

  return {
    discordRpcEnabled,
    setDiscordRpcEnabled,
    discordRpcConnected,
    setDiscordRpcConnected,
    discordClientId,
    setDiscordClientId,
    isEditingDiscordClientId,
    setIsEditingDiscordClientId,
    handleToggleDiscordRpc,
    handleSaveDiscordClientId,
    listenbrainzToken,
    setListenbrainzToken,
    listenbrainzEnabled,
    setListenbrainzEnabled,
    listenbrainzUser,
    setListenbrainzUser,
    listenbrainzTesting,
    listenbrainzStatusMsg,
    scrobbledTrackId,
    setScrobbledTrackId,
    handleTestListenbrainz,
    handleToggleListenbrainz,
    handleListenbrainzTokenChange,
    lastfmSessionKey,
    setLastfmSessionKey,
    lastfmUsername,
    setLastfmUsername,
    lastfmEnabled,
    setLastfmEnabled,
    lastfmTesting,
    lastfmStatusMsg,
    lastfmPendingToken,
    lastfmCustomKey,
    setLastfmCustomKey,
    lastfmCustomSecret,
    setLastfmCustomSecret,
    lastfmScrobbledTrackId,
    setLastfmScrobbledTrackId,
    handleConnectLastfm,
    handleConfirmLastfmAuth,
    handleDisconnectLastfm,
    handleManualLastfmSessionKeyChange,
    handleValidateLastfmSession,
    handleToggleLastfm,
    handleSaveLastfmCustomKeys,
  };
}
