import React from 'react';
import type { Translations } from '../../i18n';
import { useLiveVolume } from '../../state/livePlayback';
import type { SpectralBandTriple } from '../../types/analysis';
import type { PlaybackStatus } from '../../types/player';
import { cn } from '../../utils/cn';
import { PlayerCounter } from '../../views/player/sections/PlayerCounter';
import { CoverImage, IconButton } from '../ui';
import { Disc, Maximize2, Pause, Play, SkipBack, SkipForward } from '../ui/icons';
import { CoverLoadingOverlay } from './CoverLoadingOverlay';
import { Lamp } from './Lamp';
import type { SeekHandlers } from './useWaveformDrag';
import { VolumeIcon, VolumeSlider } from './VolumeSlider';
import { WaveformCanvas } from './WaveformCanvas';

export interface MiniPlayerWidgetProps extends Required<SeekHandlers> {
  loc: Translations;
  title: string;
  artist: string;
  album?: string | null;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  status: PlaybackStatus;
  /** Speed and pitch change, e.g. `1.25x +3.9 st`; empty when neither is changed. */
  dspChange: string;
  waveformPeaks?: number[] | null;
  waveformBands?: SpectralBandTriple[] | null;
  isWaveformLoading?: boolean;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onVolumeChange: (volume: number, immediate?: boolean) => void;
  /** Mute / unmute that remembers the last level (`usePlaybackController().handleToggleMute`). */
  onToggleMute: () => void;
  formatVolumeValue: (gain: number, unit?: 'percent' | 'db') => string;
  onRestore: () => void;
}

type MiniVolumeProps = Pick<MiniPlayerWidgetProps, 'loc' | 'onVolumeChange' | 'onToggleMute' | 'formatVolumeValue'> & {
  volumeFallback: number;
};

/** Mute and slider; the level itself is in the tooltip, because there is no room for a number. */
const MiniVolume: React.FC<MiniVolumeProps> = ({ loc, onVolumeChange, onToggleMute, formatVolumeValue, volumeFallback }) => {
  const volume = useLiveVolume(volumeFallback);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <IconButton size="sm" label={volume === 0 ? loc.player.unmute : loc.player.mute} onClick={onToggleMute} className="text-fg-secondary">
        <VolumeIcon gain={volume} />
      </IconButton>
      <VolumeSlider
        ariaLabel={loc.player.volume}
        gain={volume}
        onGainChange={onVolumeChange}
        className="w-18 min-w-0 shrink"
        title={`${loc.player.volume}: ${formatVolumeValue(volume, 'db')} (${formatVolumeValue(volume, 'percent')})`}
      />
    </div>
  );
};

/**
 * The floating mini player: the display and faceplate of Now Playing in a 360×150 window. In a window
 * too low for everything the waveform goes first (container query, so the UI scale counts too).
 */
export const MiniPlayerWidget: React.FC<MiniPlayerWidgetProps> = ({
  loc,
  title,
  artist,
  album,
  coverUrl,
  isCoverLoading = false,
  status,
  dspChange,
  waveformPeaks,
  waveformBands,
  isWaveformLoading,
  onPlayPause,
  onPrev,
  onNext,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  onVolumeChange,
  onToggleMute,
  formatVolumeValue,
  onRestore,
}) => {
  const isPlaying = status.state === 'Playing';

  return (
    <div className="flex size-full flex-col gap-1 overflow-hidden bg-deep p-1 text-fg [container-type:size]">
      <section
        aria-label={loc.nav.nowPlaying}
        className="flex min-h-0 flex-1 items-center gap-2.5 rounded-lg border border-black bg-glass px-2 py-1 inset-shadow-well"
      >
        <div className="relative flex size-19 shrink-0 items-center justify-center overflow-hidden rounded-md bg-cover-placeholder [@container(height<8.5rem)]:size-12">
          <CoverImage
            src={coverUrl}
            fallback={<Disc size={26} className="text-fg-muted" />}
            alt={loc.player.displayCover}
            draggable={false}
            className="size-full object-cover"
          />
          <CoverLoadingOverlay isLoading={isCoverLoading} size="sm" label={loc.radio.loadingCover} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm leading-snug font-bold text-fg select-text" title={title || undefined}>
                {title || 'Auralune'}
              </h2>
              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                <span className="min-w-0 truncate font-semibold text-lit-pink select-text" title={artist || undefined}>
                  {artist || loc.player.noTrack}
                </span>
                {album && (
                  <span
                    className={cn(
                      'min-w-0 shrink-2 truncate text-fg-secondary select-text',
                      // Beside a lamp in the smallest window there is only room for the artist.
                      dspChange && '[@container(width<21rem)]:hidden',
                    )}
                    title={album}
                  >
                    {album}
                  </span>
                )}
                {dspChange && <Lamp tone="cyan" title={`DSP ${dspChange}`}>{dspChange}</Lamp>}
              </div>
            </div>
            <PlayerCounter loc={loc} status={status} />
          </div>
          <div className="[@container(height<8.5rem)]:hidden">
            <WaveformCanvas
              compact
              loc={loc}
              peaks={waveformPeaks}
              spectralBands={waveformBands}
              isLoading={isWaveformLoading}
              isPlaying={isPlaying}
              durationMs={status.duration_ms || 0}
              positionMs={status.position_ms}
              height={28}
              onSeekPreview={onSeekPreview}
              onSeekCommit={onSeekCommit}
              onSeekCancel={onSeekCancel}
            />
          </div>
        </div>
      </section>

      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg border border-black bg-metal px-1.5 py-0.5 inset-shadow-plate">
        <MiniVolume
          loc={loc}
          volumeFallback={status.volume}
          onVolumeChange={onVolumeChange}
          onToggleMute={onToggleMute}
          formatVolumeValue={formatVolumeValue}
        />
        <div className="flex items-center gap-1">
          <IconButton size="sm" variant="transport" label={loc.player.previous} onClick={onPrev}>
            <SkipBack />
          </IconButton>
          <IconButton size="sm" variant="primary" label={isPlaying ? loc.player.pause : loc.player.play} onClick={onPlayPause}>
            {isPlaying ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </IconButton>
          <IconButton size="sm" variant="transport" label={loc.player.next} onClick={onNext}>
            <SkipForward />
          </IconButton>
        </div>
        <IconButton
          size="sm"
          label={`${loc.nav.miniPlayer} (${loc.common.close})`}
          onClick={onRestore}
          className="justify-self-end text-fg-secondary"
        >
          <Maximize2 />
        </IconButton>
      </div>
    </div>
  );
};
