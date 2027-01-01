import React from 'react';
import { LyricsView } from '../../../components/player/LyricsView';
import { Card, Chip, SegmentedControl } from '../../../components/ui';
import { tabIdOf } from '../../../components/ui/tabKeys';
import { Square, Tv } from '../../../components/ui/icons';
import { PLAYER_TABS, type PlayerTab } from '../../../hooks/usePlayerTab';
import { useShortcutTitle } from '../../../hooks/useShortcutBindings';
import { currentPositionMs } from '../../../state/livePlayback';
import { cn } from '../../../utils/cn';
import type { PlayerViewProps } from '../PlayerView';
import { lyricsTrack } from './playerDisplayModel';
import { PlayerQueuePanel, type PlayerQueuePanelProps } from './PlayerQueuePanel';

type PlayerPanelProps = PlayerQueuePanelProps &
  Pick<
    PlayerViewProps,
    | 'language'
    | 'status'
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
    panelRef: React.Ref<HTMLDivElement>;
  };

const PANEL_ID = 'player-panel';

/** Queue and lyrics under the stage. A dot on a tab says that something of its own is on. */
export const PlayerPanel: React.FC<PlayerPanelProps> = React.memo(({ panelRef, status, ...props }) => {
  const { handleToggleStopAfterCurrent, loc, onToggleDesktopLyrics, playerTab, setPlayerTab, showDesktopLyrics } = props;
  const titled = useShortcutTitle(loc);
  const stopAfter = Boolean(status.stop_after_current);
  const tabs: Record<PlayerTab, { label: string; title: string; isOn: boolean }> = {
    queue: { label: loc.nav.queue, title: titled('queue', loc.nav.queue), isOn: stopAfter },
    lyrics: { label: loc.nav.lyrics, title: titled('lyrics', loc.nav.lyrics), isOn: showDesktopLyrics },
  };

  return (
    <Card ref={panelRef} variant="panel" className="flex scroll-mb-(--dock-height) flex-col gap-3 pt-2">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line">
        <SegmentedControl
          variant="underline"
          label={loc.player.songTabs}
          panelId={PANEL_ID}
          value={playerTab}
          onChange={setPlayerTab}
          items={PLAYER_TABS.map((tab) => ({
            value: tab,
            title: tabs[tab].title,
            label: (
              <>
                {tabs[tab].label}
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', tabs[tab].isOn ? 'bg-accent-cyan' : 'bg-transparent')} />
              </>
            ),
          }))}
        />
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

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabIdOf(PANEL_ID, playerTab)}>
        {playerTab === 'queue' ? (
          <PlayerQueuePanel {...props} />
        ) : (
          <div className="h-105">
            <LyricsView
              {...lyricsTrack({ status, ...props })}
              trackId={status.current_track?.track_id ?? null}
              currentPositionMs={currentPositionMs(status.position_ms)}
              currentLang={props.language}
              onSeek={props.handleSeek}
            />
          </div>
        )}
      </div>
    </Card>
  );
});
