import React from 'react';
import {
  DESKTOP_LYRICS_FONT_SIZES,
  DESKTOP_LYRICS_OPACITIES,
  desktopLyricsFontSizeName,
  desktopLyricsOpacityName,
  useDesktopLyricsLook,
} from '../../../components/player/useDesktopLyricsLook';
import { SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { SegmentedRow } from '../ChoiceRow';
import { ToggleRow } from '../ToggleRow';

export const DesktopLyricsSection: React.FC<{ loc: Translations }> = ({ loc }) => {
  const { fontSize, setFontSize, opacityLevel, setOpacityLevel, isLocked, setIsLocked } = useDesktopLyricsLook();

  return (
    <SettingsGroup label={loc.settings.player.desktopLyricsGroup}>
      <SegmentedRow
        title={loc.desktopOverlay.fontSize}
        items={DESKTOP_LYRICS_FONT_SIZES.map((size) => ({ value: size, label: desktopLyricsFontSizeName(loc, size) }))}
        value={fontSize}
        onChange={setFontSize}
      />
      <SegmentedRow
        title={loc.desktopOverlay.opacity}
        items={DESKTOP_LYRICS_OPACITIES.map((level) => ({ value: level, label: desktopLyricsOpacityName(loc, level) }))}
        value={opacityLevel}
        onChange={setOpacityLevel}
      />
      <ToggleRow title={loc.desktopOverlay.lockPosition} checked={isLocked} onChange={setIsLocked} />
    </SettingsGroup>
  );
};
