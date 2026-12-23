import { useState } from 'react';
import { TAPE_TYPES, type TapeType } from '../../components/player/tapeThemes';
import { useAmbienceMode, useAmbienceOpacity } from '../../hooks/useAmbienceMode';
import { useAppPreferences } from '../../hooks/useAppPreferences';
import { useLanguage } from '../../hooks/useLanguage';
import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { useScrobblerManager } from '../../hooks/useScrobblerManager';
import { useSessionManager } from '../../hooks/useSessionManager';
import { useShallowMemo } from '../../hooks/useShallowMemo';
import { useThemeManager } from '../../hooks/useThemeManager';
import type { ShowMessage } from '../../hooks/useToasts';
import { useUpdateManager } from '../../hooks/useUpdateManager';
import { useVolumeUnit } from '../../hooks/useVolumeUnit';
import { getTranslations } from '../../i18n';
import { isNowPlayingVisualMode, type NowPlayingVisualMode } from '../../types/navigation';
import { joinManagers } from '../joinManagers';

/** How the Now Playing stage looks: cover, turntable, tape deck or VU meter. */
function useStageLook() {
  const [nowPlayingVisualMode, handleSelectNowPlayingVisualMode] = usePersistedState<NowPlayingVisualMode>(
    'auralune_nowplaying_visual_mode',
    'cover',
    { parse: (raw) => (isNowPlayingVisualMode(raw) ? raw : undefined) },
  );
  const [vinylRpm, handleSelectVinylRpm] = usePersistedState<33 | 45>('auralune_vinyl_rpm', 33, {
    parse: (raw) => (raw === '33' ? 33 : raw === '45' ? 45 : undefined),
  });
  const [tapeSpeed, handleSelectTapeSpeed] = usePersistedState<'7.5' | '3.75'>('auralune_tape_speed', '7.5', {
    parse: parseOneOf(['7.5', '3.75'] as const),
  });
  const [tapeType, handleSelectTapeType] = usePersistedState<TapeType>('auralune_tape_type', 'TYPE_II', {
    parse: parseOneOf(TAPE_TYPES),
  });
  const [ambienceOpacity] = useAmbienceOpacity();

  return {
    nowPlayingVisualMode,
    handleSelectNowPlayingVisualMode,
    vinylRpm,
    handleSelectVinylRpm,
    tapeSpeed,
    handleSelectTapeSpeed,
    tapeType,
    handleSelectTapeType,
    ambienceOpacity,
  };
}

export interface UsePreferencesDomainOptions {
  showMessage: ShowMessage;
  /** The Discord connection is watched only while its settings are open. */
  isDiscordStatusShown: boolean;
}

export function usePreferencesDomain({ showMessage, isDiscordStatusShown }: UsePreferencesDomainOptions) {
  const { language, setLanguage, changeLanguage } = useLanguage();
  const loc = getTranslations(language);
  const updateManager = useShallowMemo(useUpdateManager());
  const [appVersion, setAppVersion] = useState<string>(
    typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.1.3',
  );

  return joinManagers([
    {
      language,
      /** Shows a language that is already loaded, without saving it (start-up). */
      setLanguage,
      changeLanguage,
      loc,
      showMessage,
      updateManager,
      appVersion,
      setAppVersion,
    },
    useAppPreferences({ showMessage, loc }),
    useVolumeUnit({ loc, showMessage }),
    useThemeManager({ showMessage, loc }),
    useScrobblerManager({ isDiscordStatusShown, showMessage, loc }),
    useSessionManager({ showMessage, loc }),
    useStageLook(),
    useAmbienceMode(),
  ]);
}

export type PreferencesDomain = ReturnType<typeof usePreferencesDomain>;
