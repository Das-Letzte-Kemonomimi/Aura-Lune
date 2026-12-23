import React from 'react';
import { Pause, Play } from '../../ui/icons';
import type { Translations } from '../../../i18n';
import { formatTime } from '../../../utils/timeFormat';
import { Card, IconButton, RangeSlider } from '../../ui';

interface StemStudioTransportProps {
  currentTimeMs: number;
  durationMs: number;
  isPlaying: boolean;
  onPlayPause: () => void;
  onSeek?: (positionMs: number) => void;
  t: Translations;
}

/** Play/pause, position and seek bar at the bottom of the stem studio. */
export const StemStudioTransport: React.FC<StemStudioTransportProps> = ({
  currentTimeMs,
  durationMs,
  isPlaying,
  onPlayPause,
  onSeek,
  t,
}) => (
  <Card padding="none" className="mt-3 flex items-center justify-between rounded-2xl px-5 py-3">
    <div className="flex items-center gap-3.5">
      <IconButton
        size="lg"
        variant="primary"
        label={isPlaying ? t.player.pause : t.player.play}
        onClick={onPlayPause}
      >
        {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
      </IconButton>

      <span className="font-mono text-sm font-bold text-fg">
        {Math.floor(currentTimeMs / 60000)}:
        {Math.floor((currentTimeMs % 60000) / 1000)
          .toString()
          .padStart(2, '0')}
        {' / '}
        {Math.floor(durationMs / 60000)}:
        {Math.floor((durationMs % 60000) / 1000)
          .toString()
          .padStart(2, '0')}
      </span>
    </div>

    {/* Progress bar */}
    <div className="min-w-40 flex-1 sm:mx-4">
      <RangeSlider
        min={0}
        max={durationMs || 100}
        value={currentTimeMs}
        onChange={(v) => onSeek?.(v)}
        aria-label={t.stems.seekLabel}
        aria-valuetext={`${formatTime(currentTimeMs)} / ${formatTime(durationMs)}`}
      />
    </div>

    <div className="flex items-center gap-3 text-xs text-fg-secondary">
      <span>{t.stems.shortcutsHint}</span>
    </div>
  </Card>
);
