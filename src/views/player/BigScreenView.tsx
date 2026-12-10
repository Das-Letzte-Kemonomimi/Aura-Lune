import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import {
  Disc,
  Download,
  Upload,
  CassetteTape,
  Disc3,
  Image,
} from '../../components/ui/icons';
import { LyricsView } from '../../components';
import { type Language, getTranslations } from '../../i18n';
import { useLivePositionMs, useLiveSpectrum } from '../../state/livePlayback';
import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { BigScreenControls } from './bigscreen/BigScreenControls';
import { BigScreenTapeDeck } from './bigscreen/BigScreenTapeDeck';
import { BigScreenVinyl } from './bigscreen/BigScreenVinyl';
import { BigScreenHud } from './bigscreen/BigScreenHud';
import { BigScreenKaraoke } from './bigscreen/BigScreenKaraoke';
import { useKaraokeVocals } from '../../hooks/useKaraokeVocals';
import { cn } from '../../utils/cn';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { Button, SegmentedControl } from '../../components/ui';
import { CoverLoadingOverlay } from '../../components/player/CoverLoadingOverlay';
import type { SpectralBandTriple } from '../../types/analysis';

const BIG_SCREEN_VISUAL_MODES = ['cover', 'vinyl', 'cassette'] as const;
type BigScreenVisualMode = (typeof BIG_SCREEN_VISUAL_MODES)[number];

export interface BigScreenViewProps {
  title: string;
  artist: string;
  album?: string | null;
  format?: string;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  isTrackLoading?: boolean;
  trackPath?: string | null;
  /** Library id of the playing track; karaoke needs it to find separated vocals. */
  trackId?: number | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs?: number | null;
  volume: number;
  pitchSemitones: number;
  tempoRatio: number;
  spectrum?: number[];
  waveformPeaks?: number[];
  waveformBands?: SpectralBandTriple[];
  isWaveformLoading?: boolean;
  currentLang?: Language;
  volumeUnit?: 'percent' | 'db';
  currentChord?: string;
  onCreateStemProject?: () => void;
  onPlayPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (positionMs: number) => void;
  onSeekPreview?: (positionMs: number) => void;
  onSeekCommit?: (positionMs: number) => void;
  onVolumeChange: (volume: number) => void;
  /** Mute / unmute that remembers the last level (`usePlaybackController().handleToggleMute`). */
  onToggleMute: () => void;
  /** Volume readout in the user's unit (`useVolumeUnit().formatVolumeValue`). */
  formatVolumeValue: (gain: number) => string;
  onToggleVolumeUnit?: () => void;
  onClose: () => void;
  onFetchCover?: () => void;
  onUploadCover?: () => void;
}

export const BigScreenView: React.FC<BigScreenViewProps> = (props) => {
  const {
    title,
    artist,
    album,
    coverUrl,
    isCoverLoading = false,
    isTrackLoading = false,
    trackPath,
    trackId = null,
    isPlaying,
    positionMs: positionMsProp,
    durationMs,
    spectrum: spectrumProp,
    waveformPeaks: waveformPeaksProp,
    waveformBands: waveformBandsProp,
    isWaveformLoading = false,
    currentLang = 'en',
    onPlayPause,
    onSeek,
    onClose,
    onFetchCover,
    onUploadCover,
    onCreateStemProject,
  } = props;
  // Live position/spectrum (livePlayback): this component renders, not the whole app.
  const positionMs = useLivePositionMs(positionMsProp);
  // Live position/spectrum (livePlayback): this component renders, not the whole app.
  const spectrum = useLiveSpectrum(spectrumProp ?? []);
  const largeCoverUrl = coverUrlWithSize(coverUrl, 768);
  const t = getTranslations(currentLang);
  const [showHud, setShowHud] = useState(true);
  const [showLyrics, setShowLyrics] = useState(true);
  const [karaoke, setKaraoke] = useState(false);
  const vocals = useKaraokeVocals(karaoke, trackId);
  // Lyrics or karaoke take the right-hand column, which makes the artwork smaller.
  const hasSidePanel = showLyrics || karaoke;
  const [bottomVisualMode, setBottomVisualMode] = useState<'spectrum' | 'vumeter'>('spectrum');
  const [visualMode, handleSetVisualMode] = usePersistedState<BigScreenVisualMode>(
    'auralune_bigscreen_visual_mode',
    'vinyl',
    { parse: parseOneOf(BIG_SCREEN_VISUAL_MODES) },
  );
  const hideTimerRef = useRef<number | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const onCloseRef = useRef(onClose);
  const onPlayPauseRef = useRef(onPlayPause);

  useLayoutEffect(() => {
    isPlayingRef.current = isPlaying;
    onCloseRef.current = onClose;
    onPlayPauseRef.current = onPlayPause;
  });

  const resetHideTimer = useCallback(() => {
    setShowHud(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlayingRef.current) {
        setShowHud(false);
      }
    }, 3500);
  }, []);

  useEffect(() => {
    resetHideTimer();
  }, [isPlaying, resetHideTimer]);

  useEffect(() => {
    const handleMouseMove = () => resetHideTimer();
    window.addEventListener('mousemove', handleMouseMove);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'F11') {
        e.preventDefault();
        onCloseRef.current();
      } else if (e.code === 'Space') {
        e.preventDefault();
        onPlayPauseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('keydown', handleKeyDown);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [resetHideTimer]);

  const progress = durationMs && durationMs > 0 ? (positionMs / durationMs) * 100 : 0;
  const waveformPeaks = waveformPeaksProp ?? [];
  const waveformBands = waveformBandsProp ?? [];

  return (
    <div
      className={cn(
        'fixed inset-0 z-90 flex transform-gpu flex-col justify-between overflow-x-hidden overflow-y-auto px-[clamp(1rem,3vw,3rem)] py-[clamp(0.875rem,3vh,2.25rem)] text-fg will-change-transform',
        showHud ? 'cursor-default' : 'cursor-none',
      )}
      style={{ background: 'radial-gradient(circle at center, #140e26 0%, #06070e 100%)' }}
    >
      {/* Top HUD bar */}
      <BigScreenHud
        {...props}
        showHud={showHud}
        t={t}
        showLyrics={showLyrics && !karaoke}
        onToggleLyrics={() => {
          setShowLyrics(karaoke || !showLyrics);
          setKaraoke(false);
        }}
        karaoke={karaoke}
        onToggleKaraoke={() => setKaraoke(!karaoke)}
      />

      {/* Centre: cover and lyrics in a panoramic layout */}
      <div
        className={cn(
          'my-[clamp(0.375rem,1.5vh,1.25rem)] grid min-h-0 flex-1 items-center gap-[clamp(1rem,2.5vw,3.125rem)]',
          hasSidePanel ? 'grid-cols-1 lg:grid-cols-[minmax(0,--spacing(96))_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]',
        )}
      >
        {/* Left column: large spinning vinyl record / cover */}
        <div className="flex min-h-0 max-h-full flex-col items-center justify-center gap-[clamp(0.5rem,1.5vh,1.25rem)] overflow-y-auto text-center">
          {/* Visual mode toggle: cover / vinyl / retro cassette */}
          <SegmentedControl
            label={t.player.displayModeLabel}
            tone="purple"
            value={visualMode}
            onChange={handleSetVisualMode}
            items={[
              { value: 'cover', label: t.bigScreenModes.cover, icon: <Image size={13} /> },
              { value: 'vinyl', label: t.bigScreenModes.vinyl, icon: <Disc3 size={13} /> },
              { value: 'cassette', label: t.bigScreenModes.cassette, icon: <CassetteTape size={13} /> },
            ]}
          />

          {/* MODE 1: classic album cover */}
          {visualMode === 'cover' && (
            <div
              className={cn(
                'relative flex transform-gpu items-center justify-center overflow-hidden rounded-4xl border-2 border-line-accent transition-shadow duration-300 will-change-transform',
                hasSidePanel ? 'size-[min(21.25rem,36vh)]' : 'size-[min(27.5rem,44vh)]',
                isPlaying ? 'shadow-halo-2xl shadow-accent-purple/45' : 'shadow-panel',
              )}
              style={{
                background: largeCoverUrl
                  ? `url("${largeCoverUrl}") center/cover no-repeat`
                  : 'radial-gradient(circle at center, #1e1b4b 0%, #0f172a 60%, #030712 100%)',
              }}
            >
              {!largeCoverUrl && (
                <div
                  className={cn(
                    'flex size-4/5 items-center justify-center rounded-full border-3 border-line',
                    isPlaying && 'motion-safe:animate-spin',
                  )}
                  style={{
                    background: 'radial-gradient(circle, #0b0f19 35%, #182032 50%, #0f172a 75%, #050811 100%)',
                  }}
                >
                  <Disc size={64} className="text-accent-pink" />
                </div>
              )}
              <CoverLoadingOverlay
                isLoading={isCoverLoading || isTrackLoading}
                size="lg"
                pill
                label={isTrackLoading ? t.bottomDock.processingTrack : t.radio.loadingCover}
              />
            </div>
          )}

          {/* MODE 2: spinning vinyl with grooves, a label and a tonearm */}
          {visualMode === 'vinyl' && (
            <BigScreenVinyl {...props} coverUrl={largeCoverUrl} isCoverLoading={isCoverLoading} showLyrics={hasSidePanel} progress={progress} />
          )}

          {/* MODE 3: 90s retro cassette (spinning reels and tape) */}
          {visualMode === 'cassette' && (
            <BigScreenTapeDeck {...props} showLyrics={hasSidePanel} t={t} progress={progress} />
          )}

          <div className="flex flex-wrap gap-2">
            {onFetchCover && (
              <Button variant="tinted" tone="cyan" onClick={onFetchCover}>
                <Download /> {t.player.fetchCover}
              </Button>
            )}
            {onUploadCover && (
              <Button variant="tinted" tone="pink" onClick={onUploadCover}>
                <Upload /> {t.covers.uploadCustomCover}
              </Button>
            )}
          </div>

          <div>
            <h1
              className={cn(
                'mb-2 font-extrabold tracking-tight text-shadow-bigscreen',
                hasSidePanel ? 'text-3xl' : 'text-4xl',
              )}
            >
              {title || 'Auralune Player'}
            </h1>
            <p
              className={cn(
                'mb-1 font-semibold text-accent-pink',
                hasSidePanel ? 'text-lg' : 'text-xl',
              )}
            >
              {artist || t.player.unknownArtist}
            </p>
            {album && (
              <p className="text-sm text-fg-muted">
                {album}
              </p>
            )}
          </div>
        </div>

        {/* Right column: synced lyrics or karaoke */}
        {hasSidePanel && (
          // The lyrics are absolutely positioned inside this cell so their content
          // height never stretches the grid row (the cell sizes from the cover column).
          <div className="relative h-full min-h-[min(14rem,32vh)] min-w-0 self-stretch">
            <div className="absolute inset-0 min-w-0 overflow-hidden">
              {karaoke ? (
                <BigScreenKaraoke
                  trackTitle={title}
                  trackArtist={artist}
                  trackAlbum={album}
                  trackPath={trackPath}
                  durationSec={durationMs ? durationMs / 1000 : null}
                  positionMs={positionMs}
                  vocals={vocals}
                  onCreateStemProject={onCreateStemProject}
                  t={t}
                />
              ) : (
                <LyricsView
                  trackTitle={title}
                  trackArtist={artist}
                  trackAlbum={album}
                  trackPath={trackPath}
                  durationSec={durationMs ? durationMs / 1000 : null}
                  currentPositionMs={positionMs}
                  currentLang={currentLang}
                  onSeek={onSeek}
                  onClose={() => setShowLyrics(false)}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom control panel and HUD visualizer */}
      <BigScreenControls {...props} showHud={showHud} setBottomVisualMode={setBottomVisualMode} bottomVisualMode={bottomVisualMode} spectrum={spectrum} waveformPeaks={waveformPeaks} waveformBands={waveformBands} isWaveformLoading={isWaveformLoading} progress={progress} positionMs={positionMs} t={t} />
    </div>
  );
};
