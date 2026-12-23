import React, { useMemo } from 'react';
import { CoverArtStage } from '../../../components/player/CoverArtStage';
import { TapeDeckWidget } from '../../../components/player/TapeDeckWidget';
import { VinylTurntable } from '../../../components/player/VinylTurntable';
import { VuMeterWidget } from '../../../components/player/VuMeterWidget';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { useLiveSelector } from '../../../state/livePlayback';
import { arePlayerDeckPropsEqual } from './playerDeckMemo';
import { coverUrlWithSize } from '../../../utils/mediaUrl';
import { SegmentedControl } from '../../../components/ui';

export type PlayerDeckProps = Pick<PlayerViewProps, 'nowPlayingVisualMode' | 'handleSelectNowPlayingVisualMode' | 'loc' | 'language' | 'currentCover' | 'isCoverLoading' | 'currentPlayingTrack' | 'tracks' | 'handlePlayPause' | 'vinylRpm' | 'handleSelectVinylRpm' | 'setIsLoFiModalOpen' | 'tapeType' | 'handleSelectTapeType' | 'tapeSpeed' | 'handleSelectTapeSpeed' | 'dspBadgeTitle'> & {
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

const PlayerDeckBase: React.FC<PlayerDeckProps> = ({
  currentCover,
  currentPlayingTrack,
  dspBadgeTitle,
  handlePlayPause,
  handleSelectNowPlayingVisualMode,
  handleSelectTapeSpeed,
  handleSelectTapeType,
  handleSelectVinylRpm,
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
  const turntableBpm = useMemo(
    () =>
      currentPlayingTrack?.bpm ||
      tracks.find((t) => (currentTrackId && t.id === currentTrackId) || t.path === currentTrackUri)?.bpm ||
      null,
    [currentPlayingTrack?.bpm, tracks, currentTrackId, currentTrackUri]
  );

  const isPlaying = status.state === 'Playing';

  return (
    <div className="flex min-w-0 flex-col gap-2 py-3">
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
      />

      <div className="player-deck-body">
        <div key={nowPlayingVisualMode} className="size-full motion-safe:animate-fade-in">
          {nowPlayingVisualMode === 'turntable' ? (
            <LiveVinyl
              variant="stage"
              currentLang={language}
              coverUrl={largeCover}
              isCoverLoading={isCoverLoading}
              isPlaying={isPlaying}
              fallbackPositionMs={status.position_ms ?? 0}
              durationMs={status.duration_ms || status.current_track?.duration_ms}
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
              isPlaying={isPlaying}
              fallbackPositionMs={status.position_ms ?? 0}
              durationMs={status.duration_ms || status.current_track?.duration_ms || 180000}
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
              fill
            />
          ) : nowPlayingVisualMode === 'vumeter' ? (
            <VuMeterWidget
              spectrum={status.spectrum}
              volume={status.volume}
              isPlaying={isPlaying}
              className="size-full"
            />
          ) : (
            <div className="relative flex size-full items-center justify-center overflow-hidden rounded-xl bg-black/30">
              {largeCover && (
                <img
                  src={largeCover}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="absolute -inset-[10%] size-[120%] object-cover blur-lg brightness-50"
                />
              )}
              <CoverArtStage
                variant="deck"
                coverUrl={largeCover}
                isPlaying={isPlaying}
                isLoading={isCoverLoading || isTrackLoading}
                loadingLabel={isTrackLoading ? loc.bottomDock.processingTrack : loc.radio.loadingCover}
                playPauseLabel={isPlaying ? loc.player.pause : loc.player.play}
                onTogglePlayPause={handlePlayPause}
                className="size-[min(100cqw,100cqh)]"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/** See `statusUnchanged` in `playerDeckMemo.ts`: skips the ~20 Hz position and spectrum changes. */
export const PlayerDeck = React.memo(PlayerDeckBase, arePlayerDeckPropsEqual);
