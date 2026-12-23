import React, { useCallback, useLayoutEffect, useRef } from 'react';
import { Bookmark } from '../../../components/ui/icons';
import { WaveformCanvas } from '../../../components';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { fmt } from '../../../utils/fmt';
import { cssVars } from '../../../utils/cssVars';
import { useLiveStatus } from '../../../state/livePlayback';

export type PlayerProgressSectionProps = Pick<PlayerViewProps, 'formatTime' | 'loopPointA' | 'loopPointB' | 'setIsLoopEditorOpen' | 'loc' | 'formatTimeMs' | 'showMessage' | 'trackWaveformPeaks' | 'trackWaveformBands' | 'isWaveformLoading' | 'language' | 'handleSeek' | 'handleSeekPreview' | 'handleSeekCommit' | 'currentBookmark' | 'currentTrackBookmarks'> & {
  status: PlaybackStatus;
};

export const PlayerProgressSection: React.FC<PlayerProgressSectionProps> = React.memo(({
  currentBookmark,
  currentTrackBookmarks,
  formatTime,
  formatTimeMs,
  handleSeek,
  handleSeekCommit,
  handleSeekPreview,
  isWaveformLoading,
  language,
  loc,
  loopPointA,
  loopPointB,
  setIsLoopEditorOpen,
  showMessage,
  status: statusProp,
  trackWaveformBands,
  trackWaveformPeaks,
}) => {
  // Live position/spectrum (livePlayback): only this progress section renders ~10×/s, not PlayerView.
  const status = useLiveStatus(statusProp);
  const durationRef = useRef(status.duration_ms || 0);
  useLayoutEffect(() => {
    durationRef.current = status.duration_ms || 0;
  }, [status.duration_ms]);
  const committedByPointerRef = useRef(false);

  const onWaveformSeek = useCallback(
    (pct: number) => {
      if (durationRef.current > 0) handleSeek(Math.floor(pct * durationRef.current));
    },
    [handleSeek],
  );
  const onWaveformSeekPreview = useCallback(
    (pct: number) => {
      if (durationRef.current > 0) handleSeekPreview?.(Math.floor(pct * durationRef.current));
    },
    [handleSeekPreview],
  );
  const onWaveformSeekCommit = useCallback(
    (pct: number) => {
      if (durationRef.current <= 0) return;
      const ms = Math.floor(pct * durationRef.current);
      if (handleSeekCommit) handleSeekCommit(ms);
      else handleSeek(ms);
    },
    [handleSeek, handleSeekCommit],
  );

  const seekProgressPercent =
    status.duration_ms && status.duration_ms > 0
      ? Math.min(100, Math.max(0, (status.position_ms / status.duration_ms) * 100))
      : 0;

  return (
    <div>
      {/* The times are on the counter; the style switch sits in the display's footer. */}
      <WaveformCanvas
        peaks={trackWaveformPeaks || []}
        spectralBands={trackWaveformBands || undefined}
        isLoading={isWaveformLoading}
        progress={status.duration_ms && status.duration_ms > 0 ? (status.position_ms / status.duration_ms) * 100 : 0}
        durationMs={status.duration_ms || 0}
        positionMs={status.position_ms || 0}
        loopPointA={loopPointA}
        loopPointB={loopPointB}
        isPlaying={status.state === 'Playing'}
        height={60}
        colorPlayedStart="var(--accent-pink)"
        colorPlayedEnd="var(--accent-purple)"
        showStyleSelector={false}
        currentLang={language}
        onSeek={onWaveformSeek}
        onSeekPreview={onWaveformSeekPreview}
        onSeekCommit={onWaveformSeekCommit}
        title={`${loc.waveform.title} (${loc.waveform.hint})`}
        className="mb-2.5"
      />

      {/* Slider container with the A-B loop highlight and the bookmark marker */}
      <div className="relative isolate flex w-full items-center">
        {loopPointA !== null && loopPointB !== null && status.duration_ms && (
          <div
            className="pointer-events-none absolute top-1/2 z-1 h-2 -translate-y-1/2 rounded-sm bg-linear-to-r from-accent-cyan/65 to-accent-cyan/65 shadow-halo-sm shadow-accent-cyan/60"
            style={{
              left: `${(loopPointA / status.duration_ms) * 100}%`,
              width: `${Math.max(2, ((loopPointB - loopPointA) / status.duration_ms) * 100)}%`,
            }}
          />
        )}
        {loopPointA !== null && status.duration_ms && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSeek(loopPointA);
              showMessage(fmt(loc.player.jumpToPointAMsg, formatTimeMs(loopPointA)));
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setIsLoopEditorOpen(true);
            }}
            className="absolute -top-4 z-2 -translate-x-1/2 rounded-sm bg-accent-cyan px-1 font-mono text-xxs font-bold text-ink"
            style={{ left: `${(loopPointA / status.duration_ms) * 100}%` }}
            title={fmt(loc.player.pointATooltip, formatTimeMs(loopPointA), String(loopPointA))}
          >
            A
          </button>
        )}
        {loopPointB !== null && status.duration_ms && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSeek(loopPointB);
              showMessage(fmt(loc.player.jumpToPointBMsg, formatTimeMs(loopPointB)));
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setIsLoopEditorOpen(true);
            }}
            className="absolute -top-4 z-2 -translate-x-1/2 rounded-sm bg-accent-cyan px-1 font-mono text-xxs font-bold text-ink"
            style={{ left: `${(loopPointB / status.duration_ms) * 100}%` }}
            title={fmt(loc.player.pointBTooltip, formatTimeMs(loopPointB), String(loopPointB))}
          >
            B
          </button>
        )}
        {/* Saved bookmark marker on the timeline */}
        {currentBookmark !== null && status.duration_ms && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleSeek(currentBookmark);
            }}
            className="absolute -top-4.5 z-3 flex -translate-x-1/2 items-center gap-0.5 rounded-sm bg-deep/80 px-1 font-mono text-xxs font-bold text-lit-amber"
            style={{ left: `${(currentBookmark / status.duration_ms) * 100}%` }}
            title={`${fmt(loc.player.bookmarkJump, formatTime(currentBookmark))} (${loc.player.clickToJump})`}
          >
            <Bookmark size={9} fill="currentColor" /> {formatTime(currentBookmark)}
          </button>
        )}
        {/* Multi-point bookmark markers (track bookmarks / cue points) on the timeline */}
        {status.duration_ms && status.duration_ms > 0 && currentTrackBookmarks.map((bm) => {
          const leftPct = Math.min(100, Math.max(0, (bm.position_ms / status.duration_ms!) * 100));
          return (
            <button
              type="button"
              key={`bm-${bm.id}`}
              onClick={(e) => {
                e.stopPropagation();
                handleSeek(bm.position_ms);
                showMessage(`📌 ${bm.name} (${formatTimeMs(bm.position_ms)})`);
              }}
              className="absolute top-1/2 z-4 size-2 -translate-1/2 rotate-45 rounded-xs border border-white bg-accent-amber"
              style={{ left: `${leftPct}%` }}
              title={`📌 ${bm.name} - ${formatTimeMs(bm.position_ms)} (${loc.player.clickToJump})`}
              aria-label={`${bm.name} ${formatTimeMs(bm.position_ms)}`}
            />
          );
        })}
        <input
          type="range"
          aria-label={loc.bottomDock.seekLabel}
          aria-valuetext={formatTime(status.position_ms)}
          min={0}
          max={status.duration_ms || 100}
          value={status.position_ms}
          onChange={(e) => {
            const val = Number(e.target.value);
            if (handleSeekPreview) handleSeekPreview(val);
            else handleSeek(val);
          }}
          onPointerUp={(e) => {
            // Suppress the trailing mouseup/touchend of the same release so GStreamer receives one seek.
            committedByPointerRef.current = true;
            queueMicrotask(() => {
              committedByPointerRef.current = false;
            });
            handleSeekCommit?.(Number(e.currentTarget.value));
            e.currentTarget.blur();
          }}
          onMouseUp={(e) => {
            if (committedByPointerRef.current) return;
            handleSeekCommit?.(Number(e.currentTarget.value));
            e.currentTarget.blur();
          }}
          onTouchEnd={(e) => {
            if (committedByPointerRef.current) return;
            handleSeekCommit?.(Number(e.currentTarget.value));
            e.currentTarget.blur();
          }}
          onKeyUp={(e) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
              handleSeekCommit?.(Number(e.currentTarget.value));
            }
          }}
          onKeyDown={(e) => {
            if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) || ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
              e.currentTarget.blur();
            }
          }}
          className="relative z-3 w-full range-fill"
          style={cssVars({ '--fill': `${seekProgressPercent}%` })}
        />
      </div>
    </div>
  );
});

PlayerProgressSection.displayName = 'PlayerProgressSection';
