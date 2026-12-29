import React from 'react';
import type { Language, Translations } from '../../i18n';
import { useLiveSelector } from '../../state/livePlayback';
import type { NowPlayingVisualMode } from '../../types/navigation';
import type { PlaybackStatus } from '../../types/player';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { CoverArtStage } from './CoverArtStage';
import { TapeDeckWidget } from './TapeDeckWidget';
import type { TapeType } from './tapeThemes';
import { VinylTurntable } from './VinylTurntable';
import { VuMeterWidget } from './VuMeterWidget';

/** Position in whole seconds, so the decks render at most once a second. */
function useLiveSecondMs(fallbackPositionMs: number): number {
  const liveSecond = useLiveSelector((s) => (s.ready ? Math.floor(s.positionMs / 1000) : null));
  return liveSecond !== null ? liveSecond * 1000 : fallbackPositionMs;
}

type LiveTapeDeckProps = Omit<React.ComponentProps<typeof TapeDeckWidget>, 'positionMs'> & {
  fallbackPositionMs: number;
};

const LiveTapeDeck: React.FC<LiveTapeDeckProps> = ({ fallbackPositionMs, ...tapeProps }) => (
  <TapeDeckWidget {...tapeProps} positionMs={useLiveSecondMs(fallbackPositionMs)} />
);

type LiveVinylProps = Omit<React.ComponentProps<typeof VinylTurntable>, 'progress'> & {
  fallbackPositionMs: number;
  durationMs?: number;
};

const LiveVinyl: React.FC<LiveVinylProps> = ({ fallbackPositionMs, durationMs, ...vinylProps }) => {
  // The tonearm glides between the per-second steps.
  const positionMs = useLiveSecondMs(fallbackPositionMs);
  const progress = durationMs && durationMs > 0 ? positionMs / durationMs : 0;
  return <VinylTurntable {...vinylProps} progress={progress} />;
};

export interface DeckStageProps {
  mode: NowPlayingVisualMode;
  loc: Translations;
  language: Language;
  status: PlaybackStatus;
  coverUrl?: string | null;
  isCoverLoading?: boolean;
  trackTitle?: string;
  artistName?: string;
  bpm?: number | null;
  dspTitle?: string;
  vinylRpm: 33 | 45;
  onVinylRpmChange: (rpm: 33 | 45) => void;
  tapeType: TapeType;
  onTapeTypeChange: (type: TapeType) => void;
  tapeSpeed: '7.5' | '3.75';
  onTapeSpeedChange: (speed: '7.5' | '3.75') => void;
  /** Writes the song on the cassette label. */
  tapeShowsTrack?: boolean;
  /** Set to false to fade the controls on the vinyl and tape decks. */
  chromeVisible?: boolean;
  onTogglePlayPause: () => void;
  onOpenLoFi: () => void;
}

/**
 * The deck of Now Playing and the full player: cover, vinyl, tape or VU. It fills its parent, which
 * must be a size container (`player-deck-body`).
 */
export const DeckStage: React.FC<DeckStageProps> = ({
  mode,
  loc,
  language,
  status,
  coverUrl,
  isCoverLoading,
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
  tapeShowsTrack = false,
  chromeVisible = true,
  onTogglePlayPause,
  onOpenLoFi,
}) => {
  const largeCover = coverUrlWithSize(coverUrl, 768);
  const isPlaying = status.state === 'Playing';
  const isTrackLoading = Boolean(status.is_loading);
  const durationMs = status.duration_ms || status.current_track?.duration_ms;
  const shared = {
    currentLang: language,
    isPlaying,
    fallbackPositionMs: status.position_ms ?? 0,
    tempo: status.tempo_ratio ?? 1.0,
    rate: status.rate_ratio ?? 1.0,
    engine: status.engine,
    isDspActive: status.engine !== 'Bypass',
    trackTitle,
    artistName,
    chromeVisible,
    onOpenLoFi,
  };

  return (
    <div key={mode} className="size-full motion-safe:animate-fade-in">
      {mode === 'turntable' ? (
        <LiveVinyl
          {...shared}
          variant="stage"
          coverUrl={largeCover}
          isCoverLoading={isCoverLoading}
          durationMs={durationMs}
          dspTitle={dspTitle}
          bpm={bpm}
          onTogglePlayPause={onTogglePlayPause}
          rpm={vinylRpm}
          onRpmChange={onVinylRpmChange}
        />
      ) : mode === 'tape' ? (
        <LiveTapeDeck
          {...shared}
          durationMs={durationMs || 180000}
          tapeType={tapeType}
          onTapeTypeChange={onTapeTypeChange}
          tapeSpeed={tapeSpeed}
          onTapeSpeedChange={onTapeSpeedChange}
          showsTrack={tapeShowsTrack}
          fill
        />
      ) : mode === 'vumeter' ? (
        <VuMeterWidget volume={status.volume} isPlaying={isPlaying} className="size-full" />
      ) : (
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
            className="size-[min(100cqw,100cqh)]"
          />
        </div>
      )}
    </div>
  );
};
