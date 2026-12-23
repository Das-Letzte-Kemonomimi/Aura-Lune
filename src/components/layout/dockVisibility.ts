import type { AppTab } from '../../types/navigation';
import type { PlaybackStatus, TrackRecord } from '../../types/player';

export interface DockVisibilityInput {
  activeTab: AppTab;
  isPlayerScrolledDown: boolean;
  status: Pick<PlaybackStatus, 'state' | 'current_track'>;
  currentPlayingTrack: TrackRecord | null;
  filePath: string;
}

/** The player bar shows once something is loaded, but not next to the transport of Now Playing. */
export function isDockVisible({
  activeTab,
  isPlayerScrolledDown,
  status,
  currentPlayingTrack,
  filePath,
}: DockVisibilityInput): boolean {
  if (activeTab === 'player' && !isPlayerScrolledDown) return false;
  return Boolean(
    status.state === 'Playing' ||
      status.state === 'Paused' ||
      currentPlayingTrack ||
      status.current_track ||
      filePath,
  );
}
