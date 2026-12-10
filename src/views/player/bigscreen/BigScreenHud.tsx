import React from 'react';
import type { Translations } from '../../../i18n';
import { Minimize2, Radio, Zap, Mic2, Music, Layers, Sparkles } from '../../../components/ui/icons';
import type { BigScreenViewProps } from '../BigScreenView';
import { cn } from '../../../utils/cn';
import { Badge, Button, Chip } from '../../../components/ui';

export type BigScreenHudProps = Pick<BigScreenViewProps, 'format' | 'pitchSemitones' | 'tempoRatio' | 'currentChord' | 'onCreateStemProject' | 'onClose'> & {
  showHud: boolean;
  t: Translations;
  showLyrics: boolean;
  onToggleLyrics: () => void;
  karaoke: boolean;
  onToggleKaraoke: () => void;
};

export const BigScreenHud: React.FC<BigScreenHudProps> = ({
  currentChord,
  format,
  karaoke,
  onClose,
  onCreateStemProject,
  onToggleKaraoke,
  onToggleLyrics,
  pitchSemitones,
  showHud,
  showLyrics,
  t,
  tempoRatio,
}) => (
    <div
      className={cn(
        'flex items-center justify-between transition-opacity duration-300',
        showHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div className="flex items-center gap-3">
        <Badge size="md" tone="cyan" className="gap-1.5">
          <Radio size={14} /> PipeWire Hi-Fi • {format || 'FLAC'}
        </Badge>
        {(Math.abs(pitchSemitones) > 0.05 || Math.abs(tempoRatio - 1.0) > 0.02) && (
          <Badge size="md" tone="pink">
            <Zap size={12} /> DSP: {tempoRatio.toFixed(2)}x
          </Badge>
        )}
        {currentChord && (
          <Badge size="md" tone="pink" mono title={t.player.currentChord} className="gap-1.5 text-sm font-extrabold shadow-halo shadow-accent-pink/40">
            <Music size={14} /> {currentChord}
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-2.5">
        {onCreateStemProject && (
          <Button variant="tinted" tone="pink" size="lg" onClick={onCreateStemProject} title={t.bigScreen.createStemProject}>
            <Layers />
            {t.bigScreen.stemProject}
          </Button>
        )}

        <Chip size="lg" tone="pink" pressed={karaoke} onClick={onToggleKaraoke} title={t.karaoke.buttonTitle}>
          <Sparkles />
          {t.karaoke.button}
        </Chip>
        <Chip size="lg" tone="purple" pressed={showLyrics} onClick={onToggleLyrics}>
          <Mic2 />
          {t.nav.lyrics}
        </Chip>
        <Button size="lg" onClick={onClose} title={`${t.common.close} (Esc / F11)`}>
          <Minimize2 />
          {t.common.close} (Esc)
        </Button>
      </div>
    </div>
);
