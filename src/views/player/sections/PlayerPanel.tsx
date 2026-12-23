import React, { useRef } from 'react';
import { LyricsView } from '../../../components/player/LyricsView';
import { Card, Chip } from '../../../components/ui';
import { Square, Tv } from '../../../components/ui/icons';
import { PLAYER_TABS, type PlayerTab } from '../../../hooks/usePlayerTab';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { currentPositionMs } from '../../../state/livePlayback';
import type { PlaybackStatus } from '../../../types/player';
import { cn } from '../../../utils/cn';
import type { PlayerViewProps } from '../PlayerView';
import { PlayerQueuePanel, type PlayerQueuePanelProps } from './PlayerQueuePanel';

export type PlayerPanelProps = Omit<PlayerQueuePanelProps, 'isPlaybackPlaying'> &
  Pick<
    PlayerViewProps,
    | 'language'
    | 'playerTab'
    | 'setPlayerTab'
    | 'currentAlbum'
    | 'currentPlayingTrack'
    | 'effectiveDisplayTitle'
    | 'effectiveDisplayArtist'
    | 'filePath'
    | 'handleSeek'
    | 'handleToggleStopAfterCurrent'
    | 'showDesktopLyrics'
    | 'onToggleDesktopLyrics'
  > & {
    status: PlaybackStatus;
    panelRef?: React.Ref<HTMLDivElement>;
  };

const tabId = (tab: PlayerTab) => `player-tab-${tab}`;
const PANEL_ID = 'player-tab-panel';

/** Queue and lyrics under the stage. A dot on a tab says that something of its own is on. */
export const PlayerPanel: React.FC<PlayerPanelProps> = React.memo(({ panelRef, playerTab, setPlayerTab, ...props }) => {
  const {
    currentAlbum,
    currentPlayingTrack,
    effectiveDisplayArtist,
    effectiveDisplayTitle,
    filePath,
    handleSeek,
    handleToggleStopAfterCurrent,
    language,
    loc,
    onToggleDesktopLyrics,
    showDesktopLyrics,
    status,
  } = props;
  const titled = useShortcutTitle(loc);
  const listRef = useRef<HTMLDivElement>(null);
  const stopAfter = Boolean(status.stop_after_current);
  const tabs: Record<PlayerTab, { label: string; title: string; isOn: boolean }> = {
    queue: { label: loc.nav.queue, title: titled('queue', loc.nav.queue), isOn: stopAfter },
    lyrics: { label: loc.nav.lyrics, title: titled('lyrics', loc.nav.lyrics), isOn: showDesktopLyrics },
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = PLAYER_TABS.length - 1;
    const index = PLAYER_TABS.indexOf(playerTab);
    const next =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    setPlayerTab(PLAYER_TABS[next]);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <Card ref={panelRef} variant="panel" className="flex scroll-mb-(--dock-height) flex-col gap-3 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line">
        <div ref={listRef} role="tablist" aria-label={loc.player.songTabs} onKeyDown={onKeyDown} className="flex gap-1">
          {PLAYER_TABS.map((tab) => {
            const { label, title, isOn } = tabs[tab];
            const selected = tab === playerTab;
            return (
              <button
                key={tab}
                id={tabId(tab)}
                type="button"
                role="tab"
                data-stationary
                aria-selected={selected}
                aria-controls={PANEL_ID}
                tabIndex={selected ? 0 : -1}
                title={title}
                onClick={() => setPlayerTab(tab)}
                className="relative flex items-center gap-1.5 px-3 pt-1.5 pb-2.5 text-sm font-semibold text-fg-secondary after:absolute after:inset-x-2 after:-bottom-px after:h-0.75 after:rounded-full after:bg-transparent hover:text-fg aria-selected:text-fg aria-selected:after:bg-accent-purple"
              >
                {label}
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', isOn ? 'bg-accent-cyan' : 'bg-transparent')} />
              </button>
            );
          })}
        </div>
        {playerTab === 'queue' ? (
          <Chip
            tone="amber"
            pressed={stopAfter}
            onClick={handleToggleStopAfterCurrent}
            title={loc.player.stopAfterCurrentTooltip}
            className="mb-1.5"
          >
            <Square fill={stopAfter ? 'currentColor' : 'none'} />
            {loc.queue.stopAfterTrack}
          </Chip>
        ) : (
          <Chip
            tone="cyan"
            pressed={showDesktopLyrics}
            onClick={onToggleDesktopLyrics}
            title={loc.lyricsView.desktopLyricsToggle}
            className="mb-1.5"
          >
            <Tv />
            {loc.nav.desktopLrc}
          </Chip>
        )}
      </div>

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(playerTab)}>
        {playerTab === 'queue' ? (
          <PlayerQueuePanel
            loc={props.loc}
            queue={props.queue}
            queueLookup={props.queueLookup}
            isPlaybackPlaying={status.state === 'Playing'}
            handleCycleLoopMode={props.handleCycleLoopMode}
            handleToggleShuffle={props.handleToggleShuffle}
            handleToggleInfinityQueue={props.handleToggleInfinityQueue}
            infinityQueue={props.infinityQueue}
            handlePickFiles={props.handlePickFiles}
            setIsSaveQueueModalOpen={props.setIsSaveQueueModalOpen}
            handleClearQueue={props.handleClearQueue}
            setActiveTab={props.setActiveTab}
            handlePlayQueueIndex={props.handlePlayQueueIndex}
            handleOpenCoverPicker={props.handleOpenCoverPicker}
            handleUploadCustomCoverDirect={props.handleUploadCustomCoverDirect}
            handleOpenContainingFolder={props.handleOpenContainingFolder}
            handleOpenAlbumInLibrary={props.handleOpenAlbumInLibrary}
            setStatsModalTrack={props.setStatsModalTrack}
            setTrackToAddToPlaylist={props.setTrackToAddToPlaylist}
            setShowPlaylistModal={props.setShowPlaylistModal}
            formatTime={props.formatTime}
            handleMoveQueueItem={props.handleMoveQueueItem}
            handleMoveQueueItems={props.handleMoveQueueItems}
            handleMoveShuffleItems={props.handleMoveShuffleItems}
            handleCleanupQueue={props.handleCleanupQueue}
            handleRemoveFromQueue={props.handleRemoveFromQueue}
            handleRemoveQueueItems={props.handleRemoveQueueItems}
          />
        ) : (
          <div className="h-105">
            <LyricsView
              trackTitle={effectiveDisplayTitle}
              trackArtist={effectiveDisplayArtist}
              trackAlbum={currentAlbum?.title || status.current_track?.album || null}
              trackPath={currentPlayingTrack?.path || status.current_track?.uri || filePath || null}
              trackId={status.current_track?.track_id ?? null}
              durationSec={status.duration_ms ? status.duration_ms / 1000 : null}
              currentPositionMs={currentPositionMs(status.position_ms)}
              currentLang={language}
              onSeek={handleSeek}
            />
          </div>
        )}
      </div>
    </Card>
  );
});

PlayerPanel.displayName = 'PlayerPanel';
