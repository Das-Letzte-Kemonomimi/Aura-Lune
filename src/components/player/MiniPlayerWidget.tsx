import React from 'react';
import type { Translations, Language } from '../../i18n';
import { useStableCallback } from '../../hooks/useStableCallback';
import { useLiveVolume } from '../../state/livePlayback';
import type { SpectralBandTriple } from '../../types/analysis';
import type { PlaybackStatus } from '../../types/player';
import { cn } from '../../utils/cn';
import { formatTime } from '../../utils/timeFormat';
import { PlayerCounter } from '../../views/player/sections/PlayerCounter';
import { IconButton } from '../ui';
import { Disc, Maximize2, Pause, Play, SkipBack, SkipForward } from '../ui/icons';
import { CoverLoadingOverlay } from './CoverLoadingOverlay';
import { Lamp } from './Lamp';
import { VolumeIcon, VolumeSlider } from './VolumeSlider';
import { WaveformCanvas } from './WaveformCanvas';

export interface MiniPlayerWidgetProps {
  loc: Translations;
  language: Language;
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
  onSeek: (positionMs: number) => void;
  onSeekPreview?: (positionMs: number) => void;
  onSeekCommit?: (positionMs: number) => void;
  onSeekCancel?: () => void;
  onVolumeChange: (volume: number, immediate?: boolean) => void;
  /** Mute / unmute that remembers the last level (`usePlaybackController().handleToggleMute`). */
  onToggleMute: () => void;
  formatVolumeValue: (gain: number, unit?: 'percent' | 'db') => string;
  onRestore: () => void;
}

const WAVE_HEIGHT = 28;
const NO_PEAKS: number[] = [];

type MiniWaveProps = Pick<
  MiniPlayerWidgetProps,
  'language' | 'status' | 'waveformPeaks' | 'waveformBands' | 'isWaveformLoading' | 'onSeek' | 'onSeekPreview' | 'onSeekCommit' | 'onSeekCancel'
>;

/** The seek bar. */
const MiniWave: React.FC<MiniWaveProps> = ({
  language,
  status,
  waveformPeaks,
  waveformBands,
  isWaveformLoading,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
}) => {
  const durationMs = status.duration_ms || 0;
  const toMs = (fraction: number) => Math.round(fraction * durationMs);
  const seek = useStableCallback((fraction: number) => onSeek(toMs(fraction)));
  const previewSeek = useStableCallback((fraction: number) => onSeekPreview?.(toMs(fraction)));
  const commitSeek = useStableCallback((fraction: number) => onSeekCommit?.(toMs(fraction)));
  return (
    <WaveformCanvas
      compact
      peaks={waveformPeaks ?? NO_PEAKS}
      spectralBands={waveformBands ?? undefined}
      isLoading={isWaveformLoading}
      isPlaying={status.state === 'Playing'}
      followLivePlayback
      progress={durationMs > 0 ? (status.position_ms / durationMs) * 100 : 0}
      durationMs={durationMs}
      positionMs={status.position_ms}
      height={WAVE_HEIGHT}
      colorPlayedStart="var(--accent-pink)"
      colorPlayedEnd="var(--accent-purple)"
      showStyleSelector={false}
      currentLang={language}
      onSeek={seek}
      onSeekPreview={onSeekPreview && previewSeek}
      onSeekCommit={onSeekCommit && commitSeek}
      onSeekCancel={onSeekCancel}
    />
  );
};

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
  language,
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
  onSeek,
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
        <div className="relative flex size-19 shrink-0 items-center justify-center overflow-hidden rounded-md bg-black/30 [@container(height<8.5rem)]:size-12">
          {coverUrl ? (
            <img src={coverUrl} alt={loc.player.displayCover} draggable={false} className="size-full object-cover" />
          ) : (
            <Disc size={26} className="text-fg-muted" />
          )}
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
            <PlayerCounter loc={loc} formatTime={formatTime} fallbackPositionMs={status.position_ms} durationMs={status.duration_ms} />
          </div>
          <div className="[@container(height<8.5rem)]:hidden">
            <MiniWave
              language={language}
              status={status}
              waveformPeaks={waveformPeaks}
              waveformBands={waveformBands}
              isWaveformLoading={isWaveformLoading}
              onSeek={onSeek}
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
          <IconButton size="sm" label={loc.player.previous} onClick={onPrev} className="rounded-full text-fg">
            <SkipBack />
          </IconButton>
          <IconButton size="sm" variant="primary" label={isPlaying ? loc.player.pause : loc.player.play} onClick={onPlayPause}>
            {isPlaying ? <Pause /> : <Play />}
          </IconButton>
          <IconButton size="sm" label={loc.player.next} onClick={onNext} className="rounded-full text-fg">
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
