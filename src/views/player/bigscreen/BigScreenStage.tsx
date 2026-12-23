import React from 'react';
import {
  CassetteTape,
  Disc,
  Disc3,
  Gauge,
  Heart,
  Image,
  ListMusic,
} from '../../../components/ui/icons';
import { CoverArtStage } from '../../../components/player/CoverArtStage';
import { TapeDeckWidget } from '../../../components/player/TapeDeckWidget';
import { VinylTurntable } from '../../../components/player/VinylTurntable';
import { VuMeterWidget } from '../../../components/player/VuMeterWidget';
import { Badge, IconButton, SegmentedControl, StatusDot } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { useLiveSelector } from '../../../state/livePlayback';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import type { BigScreenViewProps } from './bigScreenTypes';

type LiveTapeDeckProps = Omit<React.ComponentProps<typeof TapeDeckWidget>, 'positionMs'> & {
  fallbackPositionMs: number;
};

const BigScreenLiveTape: React.FC<LiveTapeDeckProps> = ({ fallbackPositionMs, ...tapeProps }) => {
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const positionMs = liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
  return <TapeDeckWidget {...tapeProps} positionMs={positionMs} />;
};

type LiveVinylProps = Omit<React.ComponentProps<typeof VinylTurntable>, 'progress'> & {
  fallbackPositionMs: number;
  durationMs?: number | null;
};

const BigScreenLiveVinyl: React.FC<LiveVinylProps> = ({ fallbackPositionMs, durationMs, ...vinylProps }) => {
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const positionMs = liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
  const progress = durationMs && durationMs > 0 ? positionMs / durationMs : 0;
  return <VinylTurntable {...vinylProps} progress={progress} />;
};

export interface BigScreenStageProps {
  props: BigScreenViewProps;
  t: Translations;
  visualMode: NowPlayingVisualMode;
  onVisualModeChange: (mode: NowPlayingVisualMode) => void;
  hasSidePanel: boolean;
  showHud: boolean;
}

export const BigScreenStage: React.FC<BigScreenStageProps> = React.memo(({
  props,
  t,
  visualMode,
  onVisualModeChange,
  hasSidePanel,
  showHud,
}) => {
  const {
    title,
    artist,
    album,
    format,
    sampleRate,
    bitDepth,
    bpm,
    coverUrl,
    isCoverLoading = false,
    isTrackLoading = false,
    isFavorite = false,
    isRadioStream = false,
    cleanLiveTitle,
    nowPlayingPlaylist,
    isPlaying,
    positionMs,
    durationMs,
    volume,
    tempoRatio,
    rateRatio = 1.0,
    engine = 'Bypass',
    dspBadgeTitle,
    spectrum = [],
    currentLang = 'en',
    vinylRpm = 33,
    onVinylRpmChange,
    tapeType = 'TYPE_II',
    onTapeTypeChange,
    tapeSpeed = '7.5',
    onTapeSpeedChange,
    onPlayPause,
    onToggleFavorite,
    onMatchCover,
    onUploadCover,
    onOpenLoFiModal,
  } = props;

  const largeCoverUrl = coverUrlWithSize(coverUrl, 768);
  const playPauseLabel = `${isPlaying ? t.player.pause : t.player.play} • ${artist || t.player.unknownArtist} - ${title || 'Aura-Lune'}`;
  const qualitySummary = [
    format ? format.toUpperCase() : null,
    bitDepth ? `${bitDepth}-bit` : null,
    sampleRate ? `${(sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1)} kHz` : null,
  ]
    .filter(Boolean)
    .join(' • ');

  return (
    <div className="flex min-h-0 flex-col items-center justify-center gap-[clamp(0.65rem,1.8vh,1.35rem)] text-center">
      {/* Shared visual showcase switcher: Cover / Vinyl / Tape / VU */}
      <div
        className={cn(
          'transition-opacity duration-300',
          showHud ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
      >
        <SegmentedControl
          label={t.player.displayModeLabel}
          size="sm"
          value={visualMode}
          onChange={onVisualModeChange}
          items={[
            { value: 'cover', label: t.bigScreenModes.cover, icon: <Image size={13} /> },
            { value: 'turntable', label: t.bigScreenModes.vinyl, icon: <Disc3 size={13} /> },
            { value: 'tape', label: t.bigScreenModes.cassette, icon: <CassetteTape size={13} /> },
            { value: 'vumeter', label: t.bigScreenModes.vumeter, icon: <Gauge size={13} /> },
          ]}
        />
      </div>

      {/* Unified showcase stage */}
      <div key={visualMode} className="flex items-center justify-center motion-safe:animate-fade-in">
        {visualMode === 'turntable' ? (
          <BigScreenLiveVinyl
            variant="cinema"
            chromeVisible={showHud}
            currentLang={currentLang}
            coverUrl={largeCoverUrl}
            isCoverLoading={isCoverLoading || isTrackLoading}
            isPlaying={isPlaying}
            fallbackPositionMs={positionMs}
            durationMs={durationMs}
            dspTitle={dspBadgeTitle}
            tempo={tempoRatio}
            rate={rateRatio}
            engine={engine}
            isDspActive={engine !== 'Bypass'}
            bpm={bpm}
            trackTitle={title}
            artistName={artist}
            onTogglePlayPause={onPlayPause}
            rpm={vinylRpm}
            onRpmChange={onVinylRpmChange}
            onOpenLoFi={onOpenLoFiModal}
            className={hasSidePanel ? 'w-[clamp(15rem,40vh,24rem)]' : 'w-[clamp(18rem,46vh,30rem)]'}
          />
        ) : visualMode === 'tape' ? (
          <BigScreenLiveTape
            variant="cinema"
            chromeVisible={showHud}
            currentLang={currentLang}
            isPlaying={isPlaying}
            fallbackPositionMs={positionMs}
            durationMs={durationMs ?? 180_000}
            tempo={tempoRatio}
            rate={rateRatio}
            engine={engine}
            isDspActive={engine !== 'Bypass'}
            trackTitle={title}
            artistName={artist}
            tapeType={tapeType}
            onTapeTypeChange={onTapeTypeChange}
            tapeSpeed={tapeSpeed}
            onTapeSpeedChange={onTapeSpeedChange}
            onOpenLoFi={onOpenLoFiModal}
            className={hasSidePanel ? 'w-[clamp(15rem,40vh,24rem)]' : 'w-[clamp(18rem,46vh,30rem)]'}
          />
        ) : visualMode === 'vumeter' ? (
          <div
            className={cn(
              'flex flex-col gap-2 rounded-3xl border border-line bg-linear-to-br from-surface via-deep to-ink p-4 shadow-panel inset-shadow-well',
              hasSidePanel ? 'w-[clamp(18rem,42vw,28rem)]' : 'w-[clamp(20rem,52vw,36rem)]',
            )}
          >
            <VuMeterWidget
              spectrum={spectrum}
              volume={volume}
              isPlaying={isPlaying}
              className="h-52 w-full px-3.5 py-2.5"
            />
            <div className="flex items-center justify-between px-1">
              <span className="font-mono text-xxs text-fg-muted">
                0 VU = +4 dBu (1.23V)
              </span>
              <span
                className={cn(
                  'flex items-center gap-1.5 text-xxs font-semibold',
                  isPlaying ? 'text-accent-green' : 'text-fg-muted',
                )}
              >
                <StatusDot tone={isPlaying ? 'green' : 'neutral'} className="size-1.5" />
                {isPlaying ? t.player.meterActive : t.player.meterStandby}
              </span>
            </div>
          </div>
        ) : (
          <CoverArtStage
            variant="cinema"
            split={hasSidePanel}
            chromeVisible={showHud}
            coverUrl={largeCoverUrl}
            isPlaying={isPlaying}
            isLoading={isCoverLoading || isTrackLoading}
            loadingLabel={isTrackLoading ? t.bottomDock.processingTrack : t.radio.loadingCover}
            playPauseLabel={playPauseLabel}
            onTogglePlayPause={onPlayPause}
            onMatchCover={onMatchCover}
            onUploadCover={onUploadCover}
            matchCoverLabel={t.covers.matchCover}
            matchCoverTitle={t.covers.matchCoverTitle}
            uploadCoverLabel={t.covers.uploadCustomCover}
            disableCoverActions={isRadioStream}
          />
        )}
      </div>

      {/* Editorial track header */}
      <div className="flex max-w-2xl min-w-0 flex-col items-center gap-1.5 px-2">
        <h1
          className={cn(
            'line-clamp-2 font-extrabold tracking-tight text-fg text-shadow-bigscreen',
            hasSidePanel ? 'text-2xl xl:text-3xl' : 'text-3xl xl:text-4xl',
          )}
          title={title || 'Aura-Lune'}
        >
          {title || 'Auralune Player'}
        </h1>

        <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
          <span className={cn('truncate font-semibold text-accent-pink', hasSidePanel ? 'text-base' : 'text-lg')}>
            {artist || t.player.unknownArtist}
          </span>
          {album && (
            <span className="flex min-w-0 items-center gap-1.5 text-sm text-fg-secondary">
              <span aria-hidden="true" className="text-fg-muted">•</span>
              <Disc size={13} className="shrink-0 text-fg-muted" />
              <span className="truncate">{album}</span>
            </span>
          )}
          {onToggleFavorite && !isRadioStream && (
            <IconButton
              size="sm"
              variant="ghost"
              label={isFavorite ? t.bottomDock.removeFavorite : t.bottomDock.addFavorite}
              aria-pressed={isFavorite}
              onClick={onToggleFavorite}
              className={cn(isFavorite ? 'text-accent-pink' : 'text-fg-muted hover:text-accent-pink')}
            >
              <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} />
            </IconButton>
          )}
        </div>

        {(qualitySummary || cleanLiveTitle || nowPlayingPlaylist) && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
            {qualitySummary && (
              <Badge tone="neutral" size="xs" mono>
                {qualitySummary}
              </Badge>
            )}
            {cleanLiveTitle && (
              <Badge tone="pink" size="xs" className="gap-1.5">
                <StatusDot tone="red" pulse className="size-1.5" />
                LIVE: {cleanLiveTitle}
              </Badge>
            )}
            {nowPlayingPlaylist && (
              <Badge tone="purple" size="xs" className="max-w-72 gap-1" title={nowPlayingPlaylist.playlistName}>
                <ListMusic size={11} className="shrink-0" />
                <span className="truncate">{fmt(t.playlists.playingFrom, nowPlayingPlaylist.playlistName)}</span>
              </Badge>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
