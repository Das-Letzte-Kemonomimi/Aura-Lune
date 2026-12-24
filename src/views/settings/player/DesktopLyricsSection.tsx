import React from 'react';
import {
  DESKTOP_LYRICS_FONT_SIZES,
  DESKTOP_LYRICS_OPACITIES,
  desktopLyricsFontSizeName,
  desktopLyricsOpacityName,
  useDesktopLyricsLook,
} from '../../../components/player/useDesktopLyricsLook';
import { SegmentedControl, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { ToggleRow } from '../ToggleRow';

export const DesktopLyricsSection: React.FC<{ loc: Translations }> = ({ loc }) => {
  const { fontSize, setFontSize, opacityLevel, setOpacityLevel, isLocked, setIsLocked } = useDesktopLyricsLook();

  return (
    <SettingsGroup label={loc.settings.player.desktopLyricsGroup}>
      <SettingRow
        compact
        title={loc.desktopOverlay.fontSize}
        control={
          <SegmentedControl
            size="sm"
            label={loc.desktopOverlay.fontSize}
            items={DESKTOP_LYRICS_FONT_SIZES.map((size) => ({ value: size, label: desktopLyricsFontSizeName(loc, size) }))}
            value={fontSize}
            onChange={setFontSize}
          />
        }
      />
      <SettingRow
        compact
        title={loc.desktopOverlay.opacity}
        control={
          <SegmentedControl
            size="sm"
            label={loc.desktopOverlay.opacity}
            items={DESKTOP_LYRICS_OPACITIES.map((level) => ({ value: level, label: desktopLyricsOpacityName(loc, level) }))}
            value={opacityLevel}
            onChange={setOpacityLevel}
          />
        }
      />
      <ToggleRow title={loc.desktopOverlay.lockPosition} checked={isLocked} onChange={setIsLocked} />
    </SettingsGroup>
  );
};
