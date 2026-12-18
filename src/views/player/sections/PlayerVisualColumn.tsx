import React, { useMemo } from 'react';
import { CassetteTape, Sparkles, Upload } from '../../../components/ui/icons';
import { CoverArtStage, TAPE_TYPE_LABELS, TapeDeckWidget, VinylTurntable, VuMeterWidget } from '../../../components';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { fmt } from '../../../utils/fmt';
import { useLiveSelector } from '../../../state/livePlayback';
import { arePlayerVisualColumnPropsEqual } from './playerVisualColumnMemo';
import { cn } from '../../../utils/cn';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { Button, SegmentedControl, StatusDot } from '../../../components/ui';

export type PlayerVisualColumnProps = Pick<PlayerViewProps, 'nowPlayingVisualMode' | 'handleSelectNowPlayingVisualMode' | 'loc' | 'language' | 'currentCover' | 'isCoverLoading' | 'currentPlayingTrack' | 'tracks' | 'handlePlayPause' | 'vinylRpm' | 'handleSelectVinylRpm' | 'setIsLoFiModalOpen' | 'tapeType' | 'handleSelectTapeType' | 'tapeSpeed' | 'handleSelectTapeSpeed' | 'currentAlbum' | 'handleOpenCoverPicker' | 'albums' | 'handleUploadCustomCoverDirect' | 'dspBadgeTitle' | 'dspBadgeText'> & {
  status: PlaybackStatus;
};

type LiveTapeDeckProps = Omit<React.ComponentProps<typeof TapeDeckWidget>, 'positionMs'> & {
  fallbackPositionMs: number;
};

const LiveTapeDeck: React.FC<LiveTapeDeckProps> = ({ fallbackPositionMs, ...tapeProps }) => {
  // Updates at most 1 Hz (per-second counter / reel radii) while Tape mode is visible.
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const positionMs = liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
  return <TapeDeckWidget {...tapeProps} positionMs={positionMs} />;
};

type LiveVinylProps = Omit<React.ComponentProps<typeof VinylTurntable>, 'progress'> & {
  fallbackPositionMs: number;
  durationMs?: number;
};

const LiveVinyl: React.FC<LiveVinylProps> = ({ fallbackPositionMs, durationMs, ...vinylProps }) => {
  // Updates at most 1 Hz (the tonearm glides between the per-second steps) while Vinyl mode is visible.
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  const positionMs = liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
  const progress = durationMs && durationMs > 0 ? positionMs / durationMs : 0;
  return <VinylTurntable {...vinylProps} progress={progress} />;
};

const PlayerVisualColumnBase: React.FC<PlayerVisualColumnProps> = ({
  albums,
  currentAlbum,
  currentCover,
  currentPlayingTrack,
  dspBadgeText,
  dspBadgeTitle,
  handleOpenCoverPicker,
  handlePlayPause,
  handleSelectNowPlayingVisualMode,
  handleSelectTapeSpeed,
  handleSelectTapeType,
  handleSelectVinylRpm,
  handleUploadCustomCoverDirect,
  isCoverLoading,
  language,
  loc,
  nowPlayingVisualMode,
  setIsLoFiModalOpen,
  status,
  tapeSpeed,
  tapeType,
  tracks,
  vinylRpm,
}) => {
  // BPM of the current track: looked up in the library only when the track/library changes, not on every tick
  const largeCover = coverUrlWithSize(currentCover, 768);
  const isTrackLoading = Boolean(status.is_loading);
  const currentTrackId = status.current_track?.track_id;
  const currentTrackUri = status.current_track?.uri;
  const isPlayingRadioTrack = Boolean(
    status.current_track?.id.startsWith('radio-') ||
    (currentTrackUri && /^https?:\/\//i.test(currentTrackUri)),
  );
  const turntableBpm = useMemo(
    () =>
      currentPlayingTrack?.bpm ||
      tracks.find((t) => (currentTrackId && t.id === currentTrackId) || t.path === currentTrackUri)?.bpm ||
      null,
    [currentPlayingTrack?.bpm, tracks, currentTrackId, currentTrackUri]
  );

  return (
    <div className="flex w-full min-w-0 flex-col items-center">
      {/* Visual mode selector: cover • hi-fi vinyl • tape • VU meter */}
      <SegmentedControl
        label={loc.player.displayModeLabel}
        size="sm"
        fullWidth
        value={nowPlayingVisualMode}
        onChange={handleSelectNowPlayingVisualMode}
        items={[
          { value: 'cover', label: loc.player.displayCover },
          { value: 'turntable', label: loc.player.displayVinyl },
          { value: 'tape', label: loc.player.displayTape },
          { value: 'vumeter', label: 'VU' },
        ]}
        className="mb-2.5 max-w-69"
      />

      <div
        key={nowPlayingVisualMode}
        className="flex w-full min-w-0 flex-col items-center motion-safe:animate-fade-in"
      >
        {nowPlayingVisualMode === 'turntable' ? (
          <LiveVinyl
            currentLang={language}
            coverUrl={largeCover}
            isCoverLoading={isCoverLoading}
            isPlaying={status.state === 'Playing'}
            fallbackPositionMs={status.position_ms ?? 0}
            durationMs={status.current_track?.duration_ms}
            dspTitle={dspBadgeTitle}
            tempo={status.tempo_ratio ?? 1.0}
            rate={status.rate_ratio ?? 1.0}
            engine={status.engine}
            isDspActive={status.engine !== 'Bypass'}
            bpm={turntableBpm}
            trackTitle={status.current_track?.title || currentPlayingTrack?.title}
            artistName={status.current_track?.artist || currentPlayingTrack?.artist}
            onTogglePlayPause={handlePlayPause}
            rpm={vinylRpm}
            onRpmChange={handleSelectVinylRpm}
            onOpenLoFi={() => setIsLoFiModalOpen(true)}
          />
        ) : nowPlayingVisualMode === 'tape' ? (
          <LiveTapeDeck
            currentLang={language}
            isPlaying={status.state === 'Playing'}
            fallbackPositionMs={status.position_ms ?? 0}
            durationMs={status.current_track?.duration_ms ?? 180000}
            tempo={status.tempo_ratio ?? 1.0}
            rate={status.rate_ratio ?? 1.0}
            engine={status.engine}
            isDspActive={status.engine !== 'Bypass'}
            trackTitle={status.current_track?.title || currentPlayingTrack?.title}
            artistName={status.current_track?.artist || currentPlayingTrack?.artist}
            tapeType={tapeType}
            onTapeTypeChange={handleSelectTapeType}
            tapeSpeed={tapeSpeed}
            onTapeSpeedChange={handleSelectTapeSpeed}
            onOpenLoFi={() => setIsLoFiModalOpen(true)}
            size={265}
          />
        ) : nowPlayingVisualMode === 'vumeter' ? (
          <div className="flex h-66 w-full items-center">
            <VuMeterWidget
              spectrum={status.spectrum}
              volume={status.volume}
              isPlaying={status.state === 'Playing'}
              className="h-48 w-full"
            />
          </div>
        ) : (
          <CoverArtStage
            variant="deck"
            coverUrl={largeCover}
            isPlaying={status.state === 'Playing'}
            isLoading={isCoverLoading || isTrackLoading}
            loadingLabel={isTrackLoading ? loc.bottomDock.processingTrack : loc.radio.loadingCover}
            badgeLabel={status.current_track?.duration_ms ? 'HI-RES AUDIO' : 'PIPEWIRE'}
          />
        )}

        {/* Buttons or controls below the visual element, depending on the mode */}
        {nowPlayingVisualMode === 'cover' ? (
          <div className="mt-2.5 grid w-full max-w-66 grid-cols-2 gap-2">
            <Button
              variant="tinted"
              tone="pink"
              size="sm"
              disabled={isPlayingRadioTrack}
              onClick={() => {
                if (currentAlbum) {
                  handleOpenCoverPicker(currentAlbum);
                } else {
                  const trackAlbum = currentPlayingTrack?.album_id
                    ? albums.find((a) => a.id === currentPlayingTrack.album_id)?.title
                    : null;
                  const targetTitle =
                    status.current_track?.album ||
                    trackAlbum ||
                    status.current_track?.title ||
                    currentPlayingTrack?.title ||
                    'Unknown Album';
                  const targetArtist =
                    status.current_track?.artist ||
                    currentPlayingTrack?.artist ||
                    'Unknown Artist';
                  handleOpenCoverPicker({
                    id: 0,
                    title: targetTitle,
                    album_artist: targetArtist,
                    year: null,
                    cover_path: null,
                    release_mbid: null,
                  });
                }
              }}
              title={loc.covers.matchCoverTitle}
              className="min-w-0 whitespace-normal px-2 py-1.5 text-center leading-tight"
            >
              <Sparkles className="shrink-0" />
              <span className="min-w-0">{loc.covers.matchCover}</span>
            </Button>
            <Button
              variant="tinted"
              tone="cyan"
              size="sm"
              disabled={isPlayingRadioTrack}
              onClick={() => handleUploadCustomCoverDirect(currentAlbum)}
              title={loc.covers.uploadCustomCover}
              className="min-w-0 whitespace-normal px-2 py-1.5 text-center leading-tight"
            >
              <Upload className="shrink-0" />
              <span className="min-w-0">{loc.covers.uploadCustomCover}</span>
            </Button>
          </div>
        ) : nowPlayingVisualMode === 'turntable' ? null : nowPlayingVisualMode === 'tape' ? (
          <div className="mt-2 flex w-full justify-center">
            <div
              title={dspBadgeTitle}
              className="flex flex-wrap items-center justify-center gap-1.5 rounded-md border border-line bg-black/40 px-2.5 py-1 text-center font-mono text-xxs text-fg-muted"
            >
              <CassetteTape size={11} className="text-accent-pink" />
              {status.state === 'Playing'
                ? `${fmt(loc.player.tapePlayingStatus, tapeSpeed === '7.5' ? '7½' : '3¾', TAPE_TYPE_LABELS[tapeType])} (${dspBadgeText})`
                : fmt(loc.player.tapePausedStatus, tapeSpeed === '7.5' ? '7½' : '3¾', TAPE_TYPE_LABELS[tapeType])}
            </div>
          </div>
        ) : (
          <div className="mt-2 flex w-full max-w-69 items-center justify-between px-1">
            <span className="font-mono text-xxs text-fg-muted">
              0 VU = +4 dBu (1.23V)
            </span>
            <span
              className={cn(
                'flex items-center gap-1 text-xxs font-semibold',
                status.state === 'Playing' ? 'text-accent-green' : 'text-fg-muted',
              )}
            >
              <StatusDot tone={status.state === 'Playing' ? 'green' : 'neutral'} className="size-1.5" />
              {status.state === 'Playing' ? loc.player.meterActive : loc.player.meterStandby}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

/** See `statusUnchanged` in `playerVisualColumnMemo.ts`: skips the ~20 Hz position and spectrum changes. */
export const PlayerVisualColumn = React.memo(PlayerVisualColumnBase, arePlayerVisualColumnPropsEqual);
