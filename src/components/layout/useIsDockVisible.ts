import { usePlaybackState, useShellState } from '../../contexts/appContexts';

/** The player bar shows once something is loaded, but not next to the transport of Now Playing. */
export function useIsDockVisible(): boolean {
  const { activeTab, isPlayerScrolledDown } = useShellState();
  const { status, currentPlayingTrack, filePath } = usePlaybackState();
  if (activeTab === 'player' && !isPlayerScrolledDown) return false;
  return status.state !== 'Stopped' || Boolean(currentPlayingTrack ?? status.current_track) || filePath !== '';
}
