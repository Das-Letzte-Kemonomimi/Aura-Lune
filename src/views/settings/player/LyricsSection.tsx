import React from 'react';
import { ROMAJI_MODES, romajiModeLabels } from '../../../components/player/lyricsModel';
import { useLyricsAutoScroll } from '../../../components/player/useLyricsAutoScroll';
import { useRomajiMode } from '../../../components/player/useRomajiMode';
import { SettingsGroup } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { SelectRow } from '../ChoiceRow';
import { ToggleRow } from '../ToggleRow';

export const LyricsSection: React.FC<{ loc: Translations }> = ({ loc }) => {
  const [autoScroll, setAutoScroll] = useLyricsAutoScroll();
  const [romajiMode, setRomajiMode] = useRomajiMode();
  const text = loc.settings.player;

  return (
    <SettingsGroup label={loc.nav.lyrics}>
      <ToggleRow title={text.followSong} checked={autoScroll} onChange={setAutoScroll} />
      <SelectRow
        title={text.japaneseReading}
        description={text.japaneseReadingNote}
        value={romajiMode}
        options={ROMAJI_MODES.map((mode) => ({ value: mode, label: romajiModeLabels(mode, loc).name }))}
        onChange={setRomajiMode}
        className="w-64"
      />
    </SettingsGroup>
  );
};
