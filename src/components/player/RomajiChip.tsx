import React from 'react';
import type { Translations } from '../../i18n';
import { Chip } from '../ui';
import { Languages } from '../ui/icons';
import { nextRomajiMode, romajiModeLabels } from './lyricsModel';
import { useRomajiMode } from './useRomajiMode';

/** Cycles how Japanese is shown: as written, with furigana, with romaji, or as romaji. */
export const RomajiChip: React.FC<{ loc: Translations; size?: 'xs'; onCycle?: () => void }> = ({
  loc,
  size,
  onCycle,
}) => {
  const [mode, setMode] = useRomajiMode();
  const labels = romajiModeLabels(mode, loc);
  return (
    <Chip
      size={size}
      pressed={mode !== 'original'}
      onClick={() => {
        setMode(nextRomajiMode(mode));
        onCycle?.();
      }}
      title={`${loc.lyricsView.romajiModeTooltip}: ${labels.name}`}
    >
      <Languages />
      {labels.short}
    </Chip>
  );
};
