import React, { useCallback, useMemo } from 'react';
import {
  Bookmark,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Waves,
} from '../../../components/ui/icons';
import { VolumeIcon, VolumeSlider } from '../../../components/player/VolumeSlider';
import { WaveformCanvas } from '../../../components/player/WaveformCanvas';
import type { WaveformZoomData } from '../../../components/player/waveformDetail';
import { waveformMarkers, type WaveformMarker } from '../../../components/player/waveformMarkers';
import { Badge, Button, Chip, IconButton, ToolGroup } from '../../../components/ui';
import type { Language, Translations } from '../../../i18n';
import { useLivePositionMs, useLiveVolume } from '../../../state/livePlayback';
import type { SpectralBandTriple } from '../../../types/analysis';
import type { TrackBookmarkDto } from '../../../types/player';
import { cn } from '../../../utils/cn';
import { formatTime } from '../../../utils/timeFormat';
import type { BigScreenAmbientSpectrum } from './bigScreenModel';
import type { BigScreenViewProps } from './bigScreenTypes';

const transportClass = 'size-10.5 rounded-full border-transparent bg-white/8 text-fg';
const roundToggleClass = 'size-9 rounded-full p-0';

/** Minimal 2 px bottom-edge progress hairline shown while the HUD is hidden during playback. */
export const BigScreenIdleHairline: React.FC<{
  fallbackPositionMs: number;
  durationMs?: number | null;
  isRadioStream?: boolean;
}> = React.memo(({ fallbackPositionMs, durationMs, isRadioStream = false }) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  if (isRadioStream || !durationMs || durationMs <= 0) return null;
  const pct = Math.min(100, Math.max(0, (positionMs / durationMs) * 100));

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-0.5 bg-white/10 motion-safe:animate-fade-in"
    >
      <div
        className="h-full bg-linear-to-r from-accent-cyan via-accent-purple to-accent-pink shadow-halo-sm shadow-accent-cyan/70"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
});

const NO_BOOKMARKS: TrackBookmarkDto[] = [];

const BigScreenProgressLeaf: React.FC<{
  fallbackPositionMs: number;
  durationMs?: number | null;
  currentLang: Language;
  waveformPeaks: number[];
  waveformBands?: SpectralBandTriple[];
  waveformZoom?: WaveformZoomData;
  /** Playing and in view: the DJ wave then glides. */
  isMoving: boolean;
  isWaveformLoading: boolean;
  loopPointA?: number | null;
  loopPointB?: number | null;
  currentBookmark: number | null;
  trackBookmarks: TrackBookmarkDto[];
  onSeek: (positionMs: number) => void;
  onSeekPreview?: (positionMs: number) => void;
  onSeekCommit?: (positionMs: number) => void;
  onSeekCancel?: () => void;
  t: Translations;
}> = React.memo(({
  fallbackPositionMs,
  durationMs,
  currentLang,
  waveformPeaks,
  waveformBands,
  waveformZoom,
  isMoving,
  isWaveformLoading,
  loopPointA = null,
  loopPointB = null,
  currentBookmark,
  trackBookmarks,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  t,
}) => {
  const positionMs = useLivePositionMs(fallbackPositionMs);
  const progress = durationMs && durationMs > 0 ? Math.min(100, Math.max(0, (positionMs / durationMs) * 100)) : 0;

  const markers = useMemo(
    () => waveformMarkers({ loc: t, loopPointA, loopPointB, currentBookmark, bookmarks: trackBookmarks, canEditLoop: false }),
    [t, loopPointA, loopPointB, currentBookmark, trackBookmarks],
  );
  const onMarkerJump = useCallback((marker: WaveformMarker) => onSeek(marker.positionMs), [onSeek]);
  const toMs = (pct: number) => Math.round(pct * (durationMs ?? 0));

  const leading = (
    <div className="flex items-center gap-2 font-mono text-ui text-fg-secondary">
      <span className="min-w-12 rounded-md border border-line bg-black/35 px-2 py-0.5 text-center font-bold text-fg tabular-nums">
        {formatTime(positionMs)}
      </span>
      {(loopPointA !== null || loopPointB !== null) && (
        <Badge tone="cyan" size="xs" mono>
          <Repeat size={11} /> A–B
        </Badge>
      )}
    </div>
  );

  const trailing = (
    <span className="min-w-12 rounded-md border border-line bg-black/35 px-2 py-0.5 text-center font-mono text-ui text-fg-muted tabular-nums">
      {durationMs ? formatTime(durationMs) : '--:--'}
    </span>
  );

  return (
    <WaveformCanvas
      peaks={waveformPeaks}
      spectralBands={waveformBands}
      zoomData={waveformZoom}
      isPlaying={isMoving}
      isLoading={isWaveformLoading}
      progress={progress}
      durationMs={durationMs || 0}
      positionMs={positionMs}
      loopPointA={loopPointA}
      loopPointB={loopPointB}
      height={54}
      colorPlayedStart="var(--accent-pink)"
      colorPlayedEnd="var(--accent-purple)"
      toolbarLeading={leading}
      toolbarAfterStyle={trailing}
      currentLang={currentLang}
      onSeek={(pct) => onSeek(toMs(pct))}
      onSeekPreview={onSeekPreview && ((pct) => onSeekPreview(toMs(pct)))}
      onSeekCommit={onSeekCommit && ((pct) => onSeekCommit(toMs(pct)))}
      onSeekCancel={onSeekCancel}
      markers={markers}
      onMarkerJump={onMarkerJump}
      title={t.waveform.hint}
    />
  );
});

const BigScreenVolumeCluster: React.FC<{
  volumeFallback: number;
  volumeUnit?: 'percent' | 'db';
  t: Translations;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleVolumeUnit?: () => void;
  formatVolumeValue: (gain: number, unit?: 'percent' | 'db') => string;
}> = React.memo(({
  volumeFallback,
  volumeUnit,
  t,
  onToggleMute,
  onVolumeChange,
  onToggleVolumeUnit,
  formatVolumeValue,
}) => {
  const volume = useLiveVolume(volumeFallback);

  return (
    <ToolGroup className="flex items-center justify-center gap-2 px-1.5 py-1 sm:justify-self-end">
      <IconButton
        size="sm"
        label={volume === 0 ? t.player.unmute : t.player.mute}
        onClick={onToggleMute}
      >
        <VolumeIcon gain={volume} className={volume === 0 ? undefined : 'text-fg-secondary'} />
      </IconButton>
      <VolumeSlider
        ariaLabel={t.player.volume}
        gain={volume}
        onGainChange={onVolumeChange}
        className="w-24"
      />
      <Button
        size="sm"
        onClick={onToggleVolumeUnit}
        disabled={!onToggleVolumeUnit}
        title={t.player.volumeToggleUnitTooltip}
        className={cn(
          'shrink-0 rounded-md px-1.5 py-0.5 font-mono tabular-nums',
          volumeUnit === 'db' ? 'w-21' : 'w-13',
        )}
      >
        {formatVolumeValue(volume)}
      </Button>
    </ToolGroup>
  );
});

export type BigScreenDockProps = Pick<
  BigScreenViewProps,
  | 'volume'
  | 'volumeUnit'
  | 'isPlaying'
  | 'isRadioStream'
  | 'durationMs'
  | 'positionMs'
  | 'currentLang'
  | 'waveformPeaks'
  | 'waveformBands'
  | 'waveformZoom'
  | 'isWaveformLoading'
  | 'queue'
  | 'loopPointA'
  | 'loopPointB'
  | 'currentBookmark'
  | 'trackBookmarks'
  | 'onSeek'
  | 'onSeekPreview'
  | 'onSeekCommit'
  | 'onSeekCancel'
  | 'onPrev'
  | 'onPlayPause'
  | 'onNext'
  | 'onVolumeChange'
  | 'onToggleMute'
  | 'formatVolumeValue'
  | 'onToggleVolumeUnit'
  | 'onToggleShuffle'
  | 'onCycleLoopMode'
  | 'onSaveBookmark'
> & {
  showHud: boolean;
  t: Translations;
  ambientSpectrum: BigScreenAmbientSpectrum;
  onToggleAmbientSpectrum: () => void;
  onInteractingChange?: (interacting: boolean) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocusCapture?: () => void;
  onBlurCapture?: (e: React.FocusEvent<HTMLDivElement>) => void;
};

export const BigScreenDock: React.FC<BigScreenDockProps> = React.memo(({
  volume,
  volumeUnit,
  isPlaying,
  isRadioStream = false,
  durationMs,
  positionMs,
  currentLang = 'en',
  waveformPeaks = [],
  waveformBands,
  waveformZoom,
  isWaveformLoading = false,
  queue,
  loopPointA = null,
  loopPointB = null,
  currentBookmark = null,
  trackBookmarks = NO_BOOKMARKS,
  onSeek,
  onSeekPreview,
  onSeekCommit,
  onSeekCancel,
  onPrev,
  onPlayPause,
  onNext,
  onVolumeChange,
  onToggleMute,
  formatVolumeValue,
  onToggleVolumeUnit,
  onToggleShuffle,
  onCycleLoopMode,
  onSaveBookmark,
  showHud,
  t,
  ambientSpectrum,
  onToggleAmbientSpectrum,
  onInteractingChange,
  onPointerEnter,
  onPointerLeave,
  onFocusCapture,
  onBlurCapture,
}) => {
  const loopMode = queue?.loop_mode ?? 'None';
  const loopLabel =
    loopMode === 'Track' ? t.player.loopTrack : loopMode === 'Queue' ? t.player.loopQueue : t.player.loopOff;

  return (
    <div
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
      onPointerDownCapture={() => onInteractingChange?.(true)}
      onPointerUpCapture={() => onInteractingChange?.(false)}
      onPointerCancelCapture={() => onInteractingChange?.(false)}
      className={cn(
        'absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t border-line bg-ink/75 px-[clamp(1rem,3vw,2.5rem)] pt-2 pb-2.5 backdrop-blur-md transition-opacity duration-300',
        showHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      {/* Unified Waveform Seeker (only live position leaf inside) */}
      <BigScreenProgressLeaf
        fallbackPositionMs={positionMs}
        durationMs={durationMs}
        currentLang={currentLang}
        waveformPeaks={waveformPeaks}
        waveformBands={waveformBands}
        waveformZoom={waveformZoom}
        isMoving={isPlaying && showHud}
        isWaveformLoading={isWaveformLoading}
        loopPointA={loopPointA}
        loopPointB={loopPointB}
        currentBookmark={currentBookmark}
        trackBookmarks={trackBookmarks}
        onSeek={onSeek}
        onSeekPreview={onSeekPreview}
        onSeekCommit={onSeekCommit}
        onSeekCancel={onSeekCancel}
        t={t}
      />

      {/* 3-Column Transport Row */}
      <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
        {/* Left: Bookmark & Ambient Edge Spectrum */}
        <div className="hidden items-center gap-2 sm:flex sm:justify-self-start">
          {onSaveBookmark && !isRadioStream && (
            <Button
              variant={currentBookmark !== null ? 'tinted' : 'secondary'}
              tone="amber"
              size="sm"
              onClick={onSaveBookmark}
              title={t.player.bookmarkDesc}
            >
              <Bookmark fill={currentBookmark !== null ? 'currentColor' : 'none'} className="text-accent-amber" />
              {t.player.bookmark}
            </Button>
          )}
          <Chip
            size="sm"
            pressed={ambientSpectrum === 'ribbon'}
            onClick={onToggleAmbientSpectrum}
            title={t.bigScreen.ambientSpectrum}
          >
            <Waves />
            {t.bigScreen.ambientSpectrum}
          </Chip>
        </div>

        {/* Center: Shuffle, Prev, Play/Pause, Next, Repeat */}
        <div className="flex items-center justify-center gap-3 sm:gap-4">
          {onToggleShuffle && (
            <Chip
              pressed={Boolean(queue?.shuffle)}
              onClick={onToggleShuffle}
              aria-label={t.shortcuts.shuffle}
              title={t.shortcuts.shuffle}
              className={roundToggleClass}
            >
              <Shuffle className="size-4" />
            </Chip>
          )}

          <IconButton label={t.player.previous} onClick={onPrev} className={transportClass}>
            <SkipBack className="size-5" />
          </IconButton>

          <IconButton
            size="2xl"
            variant="primary"
            onClick={onPlayPause}
            label={isPlaying ? t.player.pause : t.player.play}
          >
            {isPlaying ? <Pause /> : <Play />}
          </IconButton>

          <IconButton label={t.player.next} onClick={onNext} className={transportClass}>
            <SkipForward className="size-5" />
          </IconButton>

          {onCycleLoopMode && (
            <Chip
              pressed={loopMode !== 'None'}
              onClick={onCycleLoopMode}
              aria-label={loopLabel}
              title={loopLabel}
              className={cn(roundToggleClass, 'relative')}
            >
              {loopMode === 'Track' ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
              {loopMode === 'Queue' && (
                <span aria-hidden="true" className="absolute right-1 bottom-1 size-1 rounded-full bg-accent-pink" />
              )}
            </Chip>
          )}
        </div>

        {/* Right: Isolated Volume Cluster */}
        <BigScreenVolumeCluster
          volumeFallback={volume}
          volumeUnit={volumeUnit}
          t={t}
          onToggleMute={onToggleMute}
          onVolumeChange={onVolumeChange}
          onToggleVolumeUnit={onToggleVolumeUnit}
          formatVolumeValue={formatVolumeValue}
        />
      </div>
    </div>
  );
});
