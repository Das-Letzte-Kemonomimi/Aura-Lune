import React from 'react';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { SegmentedControl, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import {
  BIG_SCREEN_BACKDROPS,
  BIG_SCREEN_SIDE_PANELS,
  type BigScreenBackdropMode,
  type BigScreenSidePanel,
} from '../../player/bigscreen/bigScreenModel';
import { useBigScreenLook } from '../../player/bigscreen/useBigScreenLook';
import { ToggleRow } from '../ToggleRow';

const backdropName = (loc: Translations, mode: BigScreenBackdropMode): string =>
  ({
    'cover-aura': loc.bigScreen.backdropCoverAura,
    wallpaper: loc.bigScreen.backdropWallpaper,
    void: loc.bigScreen.backdropVoid,
  })[mode];

const panelName = (loc: Translations, panel: BigScreenSidePanel): string =>
  ({
    none: loc.player.ambienceNone,
    lyrics: loc.nav.lyrics,
    karaoke: loc.karaoke.button,
    queue: loc.bigScreen.upNext,
  })[panel];

export interface FullScreenSectionProps {
  loc: Translations;
  /** Full Screen has no ambience to show while the particle effect is off. */
  ambienceMode: AmbienceMode;
}

export const FullScreenSection: React.FC<FullScreenSectionProps> = ({ loc, ambienceMode }) => {
  const look = useBigScreenLook();
  const text = loc.settings.player;

  return (
    <SettingsGroup label={loc.player.fullScreen}>
      <SettingRow compact title={loc.bigScreen.backdrop}>
        <SegmentedControl
          size="sm"
          label={loc.bigScreen.backdrop}
          items={BIG_SCREEN_BACKDROPS.map((mode) => ({ value: mode, label: backdropName(loc, mode) }))}
          value={look.backdropMode}
          onChange={look.setBackdropMode}
          className="flex-wrap"
        />
      </SettingRow>
      <SettingRow compact title={text.sidePanel}>
        <SegmentedControl
          size="sm"
          label={text.sidePanel}
          items={BIG_SCREEN_SIDE_PANELS.map((panel) => ({ value: panel, label: panelName(loc, panel) }))}
          value={look.sidePanel}
          onChange={look.setSidePanel}
          className="flex-wrap"
        />
      </SettingRow>
      <ToggleRow
        title={loc.bigScreen.ambienceFx}
        checked={look.ambienceEnabled && ambienceMode !== 'off'}
        disabled={ambienceMode === 'off'}
        onChange={look.setAmbienceEnabled}
      />
      <ToggleRow
        title={loc.bigScreen.ambientSpectrum}
        checked={look.ambientSpectrum === 'ribbon'}
        onChange={(on) => look.setAmbientSpectrum(on ? 'ribbon' : 'off')}
      />
      <ToggleRow title={text.keepControls} checked={look.pinHud} onChange={look.setPinHud} />
    </SettingsGroup>
  );
};
