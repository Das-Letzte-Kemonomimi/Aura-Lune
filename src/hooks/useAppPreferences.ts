import { useEffect } from 'react';
import type { AlbumPlaybackBehavior } from '../types/playback';
import { DEFAULT_VOLUME_OSD_POSITION, type VolumeOsdPosition } from '../components/player/VolumeOsd';
import { saveAlbumPlaybackMode } from './albumPlaybackModeSetting';
import type { Messenger } from './useAttempt';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';
import { useSwitchSetting } from './useSwitchSetting';

const VOLUME_OSD_POSITIONS = [
  'center',
  'top-right',
  'top-left',
  'bottom-center',
  'bottom-right',
  'bottom-left',
  'off',
] as const;

/** Whether the first of these on/off switches of earlier versions that was ever used says off. */
function isSwitchedOffInBrowser(...legacyKeys: string[]): boolean {
  try {
    return legacyKeys.map((key) => localStorage.getItem(key)).find((raw) => raw === 'true' || raw === 'false') === 'false';
  } catch {
    return false;
  }
}

/**
 * Owns user-facing app preferences (tray close, background cover sync toggle, listening history,
 * notifications, button glow, volume OSD, instant volume, and album playback mode).
 */
export function useAppPreferences({ showMessage, loc }: Messenger) {
  const [closeToTray, handleToggleCloseToTray] = useSwitchSetting('close_to_tray', {
    fallback: true,
    messages: { on: loc.notifications.minimizeTrayOn, off: loc.notifications.minimizeTrayOff },
    showMessage,
    loc,
  });
  const [autoFetchCoversBg, handleToggleAutoFetchCoversBg] = useSwitchSetting('auto_fetch_covers_bg', {
    fallback: true,
    showMessage,
    loc,
  });
  // Whether plays are recorded; the backend ticker caches the flag. Someone who switched the old
  // browser-side "Recap" off before the backend honoured it stays opted out.
  const [listeningHistoryEnabled, setListeningHistoryEnabled] = useSwitchSetting('listening_history_enabled', {
    fallback: true,
    wasOptedOut: () => isSwitchedOffInBrowser('auralune_recap_opt_in'),
    showMessage,
    loc,
  });
  // OS notifications when a track starts.
  const [desktopNotificationsEnabled, setDesktopNotificationsEnabled] = useSwitchSetting(
    'desktop_notifications_enabled',
    {
      fallback: true,
      wasOptedOut: () => isSwitchedOffInBrowser('auralune_desktop_notifications', 'auralune_notifications_enabled'),
      showMessage,
      loc,
    },
  );

  const [albumPlaybackMode, setAlbumPlaybackMode] = usePersistedState<AlbumPlaybackBehavior>(
    'auralune_album_playback_mode',
    'replace',
    { parse: parseOneOf(['replace', 'append', 'single']) },
  );
  // The backend reads its own copy for files that are opened from the file manager.
  useEffect(() => saveAlbumPlaybackMode(albumPlaybackMode), [albumPlaybackMode]);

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
  useEffect(() => {
    document.body.classList.toggle('disable-button-glow', !buttonGlowEnabled);
  }, [buttonGlowEnabled]);

  return {
    closeToTray,
    handleToggleCloseToTray,
    autoFetchCoversBg,
    handleToggleAutoFetchCoversBg,
    listeningHistoryEnabled,
    setListeningHistoryEnabled,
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
  };
}
