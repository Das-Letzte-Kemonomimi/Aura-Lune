import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setSetting } from '../api/settings';
import { clearRecapCache } from '../state/recapCache';
import type { Translations } from '../i18n';
import type { AlbumPlaybackBehavior } from '../types/playback';
import { DEFAULT_VOLUME_OSD_POSITION, type VolumeOsdPosition } from '../components/player/VolumeOsd';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';

export interface UseAppPreferencesOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

const VOLUME_OSD_POSITIONS = [
  'center',
  'top-right',
  'top-left',
  'bottom-center',
  'bottom-right',
  'bottom-left',
  'off',
] as const;

const ALBUM_PLAYBACK_MODES = ['replace', 'append', 'single'] as const;

/**
 * Owns user-facing app preferences (tray close, background cover sync toggle, listening history,
 * notifications, button glow, volume OSD, instant volume, and album playback mode).
 */
export function useAppPreferences({ showMessage, loc }: UseAppPreferencesOptions) {
  const [closeToTray, setCloseToTray] = useState<boolean>(true);
  const [autoFetchCoversBg, setAutoFetchCoversBg] = useState<boolean>(true);
  // Backend setting `listening_history_enabled` (play-event recording); the ticker caches the flag.
  const [listeningHistoryEnabled, setListeningHistoryEnabledState] = useState<boolean>(true);

  const [albumPlaybackMode, setAlbumPlaybackMode] = usePersistedState<AlbumPlaybackBehavior>(
    'auralune_album_playback_mode',
    'replace',
    { parse: parseOneOf(ALBUM_PLAYBACK_MODES) },
  );

  const [volumeOsdPosition, setVolumeOsdPosition] = usePersistedState<VolumeOsdPosition>(
    'auralune_volume_osd_position',
    DEFAULT_VOLUME_OSD_POSITION,
    { parse: parseOneOf(VOLUME_OSD_POSITIONS) },
  );

  const [instantVolume, setInstantVolume] = usePersistedState('auralune_instant_volume', true, {
    parse: parseBoolean,
  });

  const [buttonGlowEnabled, setButtonGlowEnabled] = usePersistedState('auralune_button_glow_enabled', true, {
    parse: parseBoolean,
  });

  // Backend setting `desktop_notifications_enabled` (OS notifications on track playback).
  const [desktopNotificationsEnabled, setDesktopNotificationsEnabledState] = useState<boolean>(true);

  useEffect(() => {
    document.body.classList.toggle('disable-button-glow', !buttonGlowEnabled);
  }, [buttonGlowEnabled]);

  const setListeningHistoryEnabled = useCallback((enabled: boolean) => {
    setListeningHistoryEnabledState(enabled);
    setSetting('listening_history_enabled', String(enabled)).catch((e: unknown) =>
      console.warn('Failed to save listening_history_enabled:', errorMessage(e))
    );
  }, []);

  const setDesktopNotificationsEnabled = useCallback((enabled: boolean) => {
    setDesktopNotificationsEnabledState(enabled);
    setSetting('desktop_notifications_enabled', String(enabled)).catch((e: unknown) =>
      console.warn('Failed to save desktop_notifications_enabled:', errorMessage(e))
    );
  }, []);

  const handleToggleCloseToTray = useCallback(async (enabled: boolean) => {
    setCloseToTray(enabled);
    try {
      await setSetting('close_to_tray', String(enabled));
      showMessage(
        enabled
          ? loc.notifications.minimizeTrayOn
          : loc.notifications.minimizeTrayOff
      );
    } catch (e: unknown) {
      console.warn('Failed to save close_to_tray:', errorMessage(e));
    }
  }, [loc.notifications.minimizeTrayOff, loc.notifications.minimizeTrayOn, showMessage]);

  const handleClearListeningHistory = useCallback(async () => {
    try {
      await invoke('clear_listening_history');
      clearRecapCache();
      showMessage(loc.notifications.listeningHistoryCleared);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`);
    }
  }, [loc.common.errorPrefix, loc.notifications.listeningHistoryCleared, showMessage]);

  const handleToggleAutoFetchCoversBg = useCallback(async (enabled: boolean) => {
    setAutoFetchCoversBg(enabled);
    try {
      await setSetting('auto_fetch_covers_bg', String(enabled));
    } catch (e: unknown) {
      console.warn('Failed to save auto_fetch_covers_bg:', errorMessage(e));
    }
  }, []);

  return {
    closeToTray,
    setCloseToTray,
    handleToggleCloseToTray,
    autoFetchCoversBg,
    setAutoFetchCoversBg,
    handleToggleAutoFetchCoversBg,
    listeningHistoryEnabled,
    setListeningHistoryEnabled,
    setListeningHistoryEnabledState,
    handleClearListeningHistory,
    albumPlaybackMode,
    setAlbumPlaybackMode,
    volumeOsdPosition,
    setVolumeOsdPosition,
    instantVolume,
    setInstantVolume,
    buttonGlowEnabled,
    setButtonGlowEnabled,
    desktopNotificationsEnabled,
    setDesktopNotificationsEnabled,
    setDesktopNotificationsEnabledState,
  };
}
