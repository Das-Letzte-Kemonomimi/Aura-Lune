import React from 'react';
import { Bookmark, ChevronDown, Metronome, Pause, Play, Repeat, Repeat1, Shuffle, Sliders, SkipBack, SkipForward, X } from '../../../components/ui/icons';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { currentPositionMs, useLiveVolume } from '../../../state/livePlayback';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { Button, Chip, IconButton, ToolGroup } from '../../../components/ui';
import { VolumeIcon, VolumeSlider } from '../../../components';

export type PlayerTransportControlsProps = Pick<PlayerViewProps, 'currentBookmark' | 'handleSaveBookmark' | 'loc' | 'activeTrackId' | 'handleJumpToBookmark' | 'formatTime' | 'handleDeleteBookmark' | 'showMessage' | 'setIsBookmarksModalOpen' | 'currentTrackBookmarks' | 'setLoopPointA' | 'formatTimeMs' | 'loopPointA' | 'setLoopPointB' | 'loopPointB' | 'setIsLoopEditorOpen' | 'setIsPracticeModeOpen' | 'practiceSession' | 'handleToggleShuffle' | 'queue' | 'handlePrevious' | 'handlePlayPause' | 'handleNext' | 'handleCycleLoopMode' | 'handleToggleMute' | 'handleVolumeChange' | 'formatVolumeValue' | 'handleToggleVolumeUnit' | 'volumeUnit'> & {
  status: PlaybackStatus;
};


/** Leaf volume cluster reading live volume from `livePlayback` so drag/smooth fades avoid `PlayerTransportControls` re-renders. */
const PlayerVolumeCluster: React.FC<{
  volumeFallback: number;
  volumeUnit: PlayerViewProps['volumeUnit'];
  loc: PlayerViewProps['loc'];
  handleToggleMute: PlayerViewProps['handleToggleMute'];
  handleVolumeChange: PlayerViewProps['handleVolumeChange'];
  handleToggleVolumeUnit: PlayerViewProps['handleToggleVolumeUnit'];
  formatVolumeValue: PlayerViewProps['formatVolumeValue'];
}> = React.memo(({
  volumeFallback,
  volumeUnit,
  loc,
  handleToggleMute,
  handleVolumeChange,
  handleToggleVolumeUnit,
  formatVolumeValue,
}) => {
  const volume = useLiveVolume(volumeFallback);
  return (
    <ToolGroup className="order-3 flex items-center gap-2 px-1.5 py-1 lg:justify-self-end">
      <IconButton
        size="sm"
        label={volume === 0 ? loc.player.unmute : loc.player.mute}
        onClick={handleToggleMute}
      >
        <VolumeIcon gain={volume} className={volume === 0 ? undefined : 'text-fg-secondary'} />
      </IconButton>
      <VolumeSlider
        ariaLabel={loc.player.volume}
        gain={volume}
        onGainChange={handleVolumeChange}
        className="w-30"
        title={`${loc.player.volume}: ${formatVolumeValue(volume, 'db')} (${formatVolumeValue(volume, 'percent')})`}
      />
      <Button
        size="sm"
        onClick={handleToggleVolumeUnit}
        title={loc.player.volumeToggleUnitTooltip}
        className={cn(
          'shrink-0 rounded-md px-1.5 py-0.5 font-mono tabular-nums',
          volumeUnit === 'db' ? 'w-21 text-accent-cyan' : 'w-13 text-accent-pink',
        )}
      >
        {formatVolumeValue(volume)}
      </Button>
    </ToolGroup>
  );
});


/** Round transport button (previous, next). */
const transportClass = 'size-9.5 rounded-full border-transparent bg-white/8 text-fg';
/** Round toggle (shuffle, repeat). */
const roundToggleClass = 'size-9 rounded-full p-0';

// Memo: the section does not depend on the playback position, so it does not render on every status frame.
export const PlayerTransportControls: React.FC<PlayerTransportControlsProps> = React.memo(({
  activeTrackId,
  currentBookmark,
  currentTrackBookmarks,
  formatTime,
  formatTimeMs,
  formatVolumeValue,
  handleCycleLoopMode,
  handleDeleteBookmark,
  handleJumpToBookmark,
  handleNext,
  handlePlayPause,
  handlePrevious,
  handleSaveBookmark,
  handleToggleMute,
  handleToggleShuffle,
  handleToggleVolumeUnit,
  handleVolumeChange,
  loc,
  loopPointA,
  loopPointB,
  practiceSession,
  queue,
  setIsBookmarksModalOpen,
  setIsLoopEditorOpen,
  setIsPracticeModeOpen,
  setLoopPointA,
  setLoopPointB,
  showMessage,
  status,
  volumeUnit,
}) => {
  const hasLoopPoint = loopPointA !== null || loopPointB !== null;
  const hasPoints = currentTrackBookmarks.length > 0;
  const openPointsMenu = () => {
    if (!activeTrackId && !status.current_track?.track_id) {
      showMessage(loc.player.loadTrackToManageBookmarks, true);
      return;
    }
    setIsBookmarksModalOpen(true);
  };
  const playing = status.state === 'Playing';
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 items-center gap-x-4 gap-y-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {/* Media transport: the centre of the row */}
        <div className="order-1 flex items-center justify-center gap-2 lg:order-2 lg:justify-self-center">
          <Chip
            tone="cyan"
            pressed={queue.shuffle}
            onClick={handleToggleShuffle}
            aria-label={loc.shortcuts.shuffle}
            title={loc.shortcuts.shuffle}
            className={roundToggleClass}
          >
            <Shuffle className="size-4" />
          </Chip>

          <IconButton label={loc.player.previous} onClick={handlePrevious} className={transportClass}>
            <SkipBack />
          </IconButton>
          <IconButton
            size="xl"
            variant="primary"
            onClick={handlePlayPause}
            label={playing ? loc.player.pause : loc.player.play}
          >
            {playing ? <Pause /> : <Play />}
          </IconButton>
          <IconButton label={loc.player.next} onClick={handleNext} className={transportClass}>
            <SkipForward />
          </IconButton>

          <Chip
            tone="pink"
            pressed={queue.loop_mode !== 'None'}
            onClick={handleCycleLoopMode}
            aria-label={queue.loop_mode === 'Track' ? loc.player.loopTrack : queue.loop_mode === 'Queue' ? loc.player.loopQueue : loc.player.loopOff}
            title={queue.loop_mode === 'Track' ? loc.player.loopTrack : queue.loop_mode === 'Queue' ? loc.player.loopQueue : loc.player.loopOff}
            className={cn(roundToggleClass, 'relative')}
          >
            {queue.loop_mode === 'Track' ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
            {queue.loop_mode === 'Queue' && (
              <span aria-hidden="true" className="absolute right-1 bottom-1 size-1 rounded-full bg-accent-pink" />
            )}
          </Chip>
        </div>

        {/* Tools: grouped by purpose, wrapping as clusters instead of single buttons */}
        <div className="order-2 flex flex-wrap items-center gap-1.5 lg:order-1 lg:justify-self-start">
          <ToolGroup size="sm" className="flex items-center gap-1">
            {/* One bookmark control: click saves a bookmark, the attached options button opens the points menu */}
            <div className="flex items-center">
              <Button
                variant={activeTrackId ? 'tinted' : 'secondary'}
                tone="amber"
                size="sm"
                onClick={handleSaveBookmark}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openPointsMenu();
                }}
                title={loc.player.bookmarkDesc}
                className="h-7 rounded-r-none"
              >
                <Bookmark fill={activeTrackId ? 'currentColor' : 'none'} className="text-accent-amber" />
                {loc.player.bookmark}
              </Button>
              {/* Neutral while the track has no points; takes the points colour (cyan) once it has some */}
              <Button
                variant={hasPoints ? 'tinted' : 'secondary'}
                tone={hasPoints ? 'cyan' : undefined}
                size="sm"
                onClick={openPointsMenu}
                aria-label={loc.player.bookmarkOptions}
                title={hasPoints ? fmt(loc.player.bookmarksModalTitle, String(currentTrackBookmarks.length)) : loc.player.bookmarkOptions}
                className="h-7 rounded-l-none border-l-0 px-1.5"
              >
                {hasPoints && <span className="font-mono text-2xs font-bold">{currentTrackBookmarks.length}</span>}
                <ChevronDown className="size-3" />
              </Button>
            </div>
          </ToolGroup>

          <ToolGroup size="sm" className="flex items-center gap-1">
            <Chip
              tone="cyan"
              pressed={loopPointA !== null}
              onClick={() => {
                const pos = currentPositionMs(status.position_ms);
                setLoopPointA(pos);
                showMessage(fmt(loc.player.pointAUpdatedMsg, formatTimeMs(pos)));
              }}
              title={loopPointA !== null
                ? fmt(loc.player.pointATooltip, formatTimeMs(loopPointA), String(loopPointA))
                : loc.player.setPointAAtCurrent}
              className="h-7 min-w-8 font-bold"
            >
              A
            </Chip>
            <Chip
              tone="pink"
              pressed={loopPointB !== null}
              onClick={() => {
                const pos = currentPositionMs(status.position_ms);
                setLoopPointB(pos);
                showMessage(fmt(loc.player.pointBUpdatedMsg, formatTimeMs(pos)));
              }}
              title={loopPointB !== null
                ? fmt(loc.player.pointBTooltip, formatTimeMs(loopPointB), String(loopPointB))
                : loc.player.setPointBAtCurrent}
              className="h-7 min-w-8 font-bold"
            >
              B
            </Chip>

            <Chip
              tone="cyan"
              pressed={loopPointA !== null && loopPointB !== null}
              onClick={() => setIsLoopEditorOpen(true)}
              aria-label={loc.player.editLoopTooltip}
              title={loc.player.editLoopTooltip}
              className="h-7 min-w-8 px-2"
            >
              <Sliders />
            </Chip>

            <Chip
              tone="cyan"
              pressed={practiceSession.phase !== 'idle'}
              onClick={() => setIsPracticeModeOpen(true)}
              aria-label={loc.practice.title}
              title={loc.practice.title}
              className="h-7 min-w-8 px-2"
            >
              <Metronome />
            </Chip>
          </ToolGroup>
        </div>

        {/* Volume */}
        <PlayerVolumeCluster
          volumeFallback={status.volume}
          volumeUnit={volumeUnit}
          loc={loc}
          handleToggleMute={handleToggleMute}
          handleVolumeChange={handleVolumeChange}
          handleToggleVolumeUnit={handleToggleVolumeUnit}
          formatVolumeValue={formatVolumeValue}
        />
      </div>

      {/* Slim contextual pill row when a bookmark or A-B loop point is active */}
      {(currentBookmark !== null || hasLoopPoint) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {currentBookmark !== null && (
            <ToolGroup size="sm" className="flex items-center gap-0.5 px-1 py-0.5">
              <Button
                variant="tinted"
                tone="amber"
                size="sm"
                onClick={() => handleJumpToBookmark(currentBookmark)}
                title={fmt(loc.player.bookmarkJump, formatTime(currentBookmark))}
                className="h-6.5 rounded-lg px-2 font-mono tabular-nums"
              >
                <Bookmark fill="currentColor" className="size-3 text-accent-amber" />
                {formatTime(currentBookmark)}
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={handleDeleteBookmark}
                aria-label={loc.player.bookmarkDelete}
                title={loc.player.bookmarkDelete}
                className="h-6.5 rounded-lg px-1.5"
              >
                <X />
              </Button>
            </ToolGroup>
          )}

          {hasLoopPoint && (
            <ToolGroup size="sm" className="flex items-center gap-1 px-1.5 py-0.5">
              {loopPointA !== null && (
                <button
                  type="button"
                  onClick={() => setIsLoopEditorOpen(true)}
                  title={fmt(loc.player.pointATooltip, formatTimeMs(loopPointA), String(loopPointA))}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-mono text-2xs font-semibold text-accent-cyan tabular-nums hover:bg-white/5"
                >
                  A {formatTimeMs(loopPointA)}
                </button>
              )}
              {loopPointB !== null && (
                <button
                  type="button"
                  onClick={() => setIsLoopEditorOpen(true)}
                  title={fmt(loc.player.pointBTooltip, formatTimeMs(loopPointB), String(loopPointB))}
                  className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 font-mono text-2xs font-semibold text-accent-pink tabular-nums hover:bg-white/5"
                >
                  B {formatTimeMs(loopPointB)}
                </button>
              )}
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  setLoopPointA(null);
                  setLoopPointB(null);
                  showMessage(loc.player.clearedLoopMsg);
                }}
                aria-label={loc.shortcuts.loopClear}
                title={loc.shortcuts.loopClear}
                className="h-6.5 rounded-lg px-1.5"
              >
                <X />
              </Button>
            </ToolGroup>
          )}
        </div>
      )}
    </div>
  );
});
