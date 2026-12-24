import React from 'react';
import { ROMAJI_MODES, romajiModeLabels } from '../../../components/player/lyricsModel';
import { useLyricsAutoScroll } from '../../../components/player/useLyricsAutoScroll';
import { useRomajiMode } from '../../../components/player/useRomajiMode';
import { Select, SettingRow, SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { ToggleRow } from '../ToggleRow';

export const LyricsSection: React.FC<{ loc: Translations }> = ({ loc }) => {
  const [autoScroll, setAutoScroll] = useLyricsAutoScroll();
  const [romajiMode, setRomajiMode] = useRomajiMode();
  const text = loc.settings.player;

  return (
    <SettingsGroup label={loc.nav.lyrics}>
      <ToggleRow title={text.followSong} checked={autoScroll} onChange={setAutoScroll} />
      <SettingRow
        compact
        title={text.japaneseReading}
        description={text.japaneseReadingNote}
        control={
          <Select
            aria-label={text.japaneseReading}
            value={romajiMode}
            options={ROMAJI_MODES.map((mode) => ({ value: mode, label: romajiModeLabels(mode, loc).name }))}
            onChange={setRomajiMode}
            align="end"
            className="w-64"
          />
        }
      />
    </SettingsGroup>
  );
};
