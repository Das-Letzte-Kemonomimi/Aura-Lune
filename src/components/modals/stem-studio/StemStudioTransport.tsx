import React from 'react';
import { Pause, Play } from '../../ui/icons';
import type { Translations } from '../../../i18n';
import { useLivePositionMs } from '../../../state/livePlayback';
import { formatTime } from '../../../utils/timeFormat';
import { Card, IconButton, RangeSlider } from '../../ui';

interface StemStudioTransportProps {
  /** The position until the live one arrives. */
  currentTimeMs: number;
  durationMs: number;
  isPlaying: boolean;
  onPlayPause: () => void;
  onSeek?: (positionMs: number) => void;
  t: Translations;
}

/** Play/pause, position and seek bar at the bottom of the stem studio. Only this part follows the live position. */
export const StemStudioTransport: React.FC<StemStudioTransportProps> = ({
  currentTimeMs: givenTimeMs,
  durationMs,
  isPlaying,
  onPlayPause,
  onSeek,
  t,
}) => {
  const currentTimeMs = useLivePositionMs(givenTimeMs);
  const elapsed = `${formatTime(currentTimeMs)} / ${formatTime(durationMs)}`;
  return (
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
          {elapsed}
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
          aria-valuetext={elapsed}
        />
      </div>

      <div className="flex items-center gap-3 text-xs text-fg-secondary">
        <span>{t.stems.shortcutsHint}</span>
      </div>
    </Card>
  );
};
