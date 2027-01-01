import React from 'react';
import type { Translations } from '../../i18n';
import { useLiveSelector } from '../../state/livePlayback';
import type { NowPlayingVisualMode } from '../../types/navigation';
import type { PlaybackStatus } from '../../types/player';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { playbackSpeed } from '../../utils/playbackSpeed';
import { CoverArtStage } from './CoverArtStage';
import { TapeDeckWidget } from './TapeDeckWidget';
import type { TapeSpeed, TapeType } from './tapeThemes';
import type { VinylRpm } from './vinyl/vinylModel';
import { VinylTurntable } from './VinylTurntable';
import { VuMeterWidget } from './VuMeterWidget';

/** Position in whole seconds, so the decks render at most once a second. */
function useLiveSecondMs(fallbackPositionMs: number): number {
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  return liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
}

const LiveTapeDeck: React.FC<React.ComponentProps<typeof TapeDeckWidget> & { positionMs: number }> = (props) => (
  <TapeDeckWidget {...props} positionMs={useLiveSecondMs(props.positionMs)} />
);

type LiveVinylProps = Omit<React.ComponentProps<typeof VinylTurntable>, 'progress'> & {
  positionMs: number;
  durationMs: number;
};

const LiveVinyl: React.FC<LiveVinylProps> = ({ positionMs: fallbackPositionMs, durationMs, ...vinylProps }) => {
  // The tonearm glides between the per-second steps.
  const positionMs = useLiveSecondMs(fallbackPositionMs);
  return <VinylTurntable {...vinylProps} progress={durationMs > 0 ? positionMs / durationMs : 0} />;
};

interface DeckStageProps {
  mode: NowPlayingVisualMode;
  loc: Translations;
  status: PlaybackStatus;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  trackTitle?: string;
  artistName?: string;
  bpm?: number | null;
  dspTitle?: string;
  vinylRpm: VinylRpm;
  onVinylRpmChange: (rpm: VinylRpm) => void;
  tapeType: TapeType;
  onTapeTypeChange: (type: TapeType) => void;
  tapeSpeed: TapeSpeed;
  onTapeSpeedChange: (speed: TapeSpeed) => void;
  /** Writes the song on the cassette label. */
  tapeShowsTrack?: boolean;
  /** Set to false to fade the controls on the vinyl and tape decks. */
  chromeVisible?: boolean;
  onTogglePlayPause: () => void;
  onOpenLoFi: () => void;
}

const Deck: React.FC<DeckStageProps> = ({
  mode,
  loc,
  status,
  coverUrl,
  isCoverLoading = false,
  trackTitle,
  artistName,
  bpm,
  dspTitle,
  vinylRpm,
  onVinylRpmChange,
  tapeType,
  onTapeTypeChange,
  tapeSpeed,
  onTapeSpeedChange,
  tapeShowsTrack,
  chromeVisible,
  onTogglePlayPause,
  onOpenLoFi,
}) => {
  const largeCover = coverUrlWithSize(coverUrl, 768);
  const isPlaying = status.state === 'Playing';
  const durationMs = status.duration_ms || status.current_track?.duration_ms || 0;
  const shared = {
    loc,
    isPlaying,
    positionMs: status.position_ms,
    speed: playbackSpeed({ engine: status.engine, tempo: status.tempo_ratio, rate: status.rate_ratio }),
    trackTitle,
    artistName,
    chromeVisible,
    onOpenLoFi,
  };

  switch (mode) {
    case 'turntable':
      return (
        <LiveVinyl
          {...shared}
          coverUrl={largeCover}
          isCoverLoading={isCoverLoading}
          durationMs={durationMs}
          dspTitle={dspTitle}
          bpm={bpm}
          onTogglePlayPause={onTogglePlayPause}
          rpm={vinylRpm}
          onRpmChange={onVinylRpmChange}
        />
      );
    case 'tape':
      return (
        <LiveTapeDeck
          {...shared}
          durationMs={durationMs || undefined}
          tapeType={tapeType}
          onTapeTypeChange={onTapeTypeChange}
          tapeSpeed={tapeSpeed}
          onTapeSpeedChange={onTapeSpeedChange}
          showsTrack={tapeShowsTrack}
        />
      );
    case 'vumeter':
      return <VuMeterWidget volume={status.volume} isPlaying={isPlaying} />;
    case 'cover': {
      const isTrackLoading = Boolean(status.is_loading);
      return (
        <div className="relative flex size-full items-center justify-center overflow-hidden rounded-xl bg-black/30">
          {largeCover && (
            <div aria-hidden="true" className="absolute -inset-[10%] transform-gpu will-change-transform">
              <img src={largeCover} alt="" draggable={false} className="size-full object-cover blur-lg brightness-50" />
            </div>
          )}
          <CoverArtStage
            coverUrl={largeCover}
            isPlaying={isPlaying}
            isLoading={isCoverLoading || isTrackLoading}
            loadingLabel={isTrackLoading ? loc.bottomDock.processingTrack : loc.radio.loadingCover}
            playPauseLabel={isPlaying ? loc.player.pause : loc.player.play}
            onTogglePlayPause={onTogglePlayPause}
          />
        </div>
      );
    }
  }
};

/**
 * The deck of Now Playing and the full player: cover, vinyl, tape or VU. It fills its parent, which
 * must be a size container (`player-deck-body`).
 */
export const DeckStage: React.FC<DeckStageProps> = React.memo((props) => (
  <div key={props.mode} className="size-full motion-safe:animate-fade-in">
    <Deck {...props} />
  </div>
));
