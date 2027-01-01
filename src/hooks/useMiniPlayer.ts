import { useState } from 'react';
import { invoke } from '../api/ipc';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

/** The floating mini-player window. */
export function useMiniPlayer(messenger: Messenger) {
  const attempt = useAttempt(messenger);
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);

  const toggleMiniPlayer = useStableCallback(async () => {
    const mini = !isMiniPlayer;
    if (await attempt(() => invoke('set_mini_player_mode', { mini }))) setIsMiniPlayer(mini);
  });

  return { isMiniPlayer, toggleMiniPlayer };
}
