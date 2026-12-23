import { usePlaybackState, usePreferencesState, useShellState } from '../../../contexts/appContexts';
import { AnimeAmbienceFX } from '../../player/AnimeAmbienceFX';
import { VolumeOsd } from '../../player/VolumeOsd';
import { BackgroundLayer } from '../BackgroundLayer';
import { StartupSplash } from '../StartupSplash';

function VolumeOsdHost() {
  const { volumeOsdPosition, volumeUnit } = usePreferencesState();
  const { status } = usePlaybackState();
  return <VolumeOsd volume={status.volume} position={volumeOsdPosition} unit={volumeUnit} />;
}

/** The wallpaper, the splash screen, the volume display and the ambience effect. */
export function AppBackdrop() {
  const prefs = usePreferencesState();
  const { bootState, isBigScreen } = useShellState();

  return (
    <>
      <BackgroundLayer themeBgImage={prefs.themeBgImage} themeBlur={prefs.themeBlur} themeOverlay={prefs.themeOverlay} />
      {!bootState.isReady && <StartupSplash bootState={bootState} appVersion={prefs.appVersion} loc={prefs.loc} />}
      <VolumeOsdHost />
      <AnimeAmbienceFX mode={isBigScreen ? 'off' : prefs.ambienceMode} opacity={prefs.ambienceOpacity} />
    </>
  );
}
