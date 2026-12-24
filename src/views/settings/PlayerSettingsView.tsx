import React from 'react';
import { Disc3 } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import { SettingsPage } from './SettingsPage';
import { AmbienceSection, type AmbienceSectionProps } from './player/AmbienceSection';
import { StageSection, type StageSectionProps } from './player/StageSection';
import { DesktopLyricsSection } from './player/DesktopLyricsSection';
import { FullScreenSection } from './player/FullScreenSection';
import { LyricsSection } from './player/LyricsSection';
import { VisualsSection } from './player/VisualsSection';

export interface PlayerSettingsViewProps extends Omit<StageSectionProps, 'loc'>, Omit<AmbienceSectionProps, 'loc'> {
  loc: Translations;
}

/** Now Playing: the stage, visualizer, waveform, effects, lyrics and Full Screen. */
export const PlayerSettingsView: React.FC<PlayerSettingsViewProps> = ({
  loc,
  ambienceMode,
  onSelectAmbienceMode,
  onOpenAppearance,
  ...stageProps
}) => (
  <SettingsPage title={loc.settings.nav.player} icon={<Disc3 />}>
    <StageSection loc={loc} {...stageProps} />
    <VisualsSection loc={loc} />
    <AmbienceSection
      loc={loc}
      ambienceMode={ambienceMode}
      onSelectAmbienceMode={onSelectAmbienceMode}
      onOpenAppearance={onOpenAppearance}
    />
    <LyricsSection loc={loc} />
    <DesktopLyricsSection loc={loc} />
    <FullScreenSection loc={loc} ambienceMode={ambienceMode} />
  </SettingsPage>
);
