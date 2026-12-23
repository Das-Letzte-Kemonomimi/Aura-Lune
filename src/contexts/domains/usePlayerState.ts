import { useState } from 'react';
import type { PlaybackStatus } from '../../types/playback';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';

/** What is loaded in the player. Several domains read and set it, so it belongs to none of them. */
export function usePlayerState() {
  const [status, setStatus] = useState<PlaybackStatus>(DEFAULT_PLAYBACK_STATUS);
  const [filePath, setFilePath] = useState('');
  const [activeTrackId, setActiveTrackId] = useState<number | null>(null);
  /** A cover that is not in the library: live radio streams and direct URLs. */
  const [trackDirectCover, setTrackDirectCover] = useState<string | null>(null);

  return {
    status,
    setStatus,
    filePath,
    setFilePath,
    activeTrackId,
    setActiveTrackId,
    trackDirectCover,
    setTrackDirectCover,
  };
}

export type PlayerState = ReturnType<typeof usePlayerState>;
