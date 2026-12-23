import { Channel } from '@tauri-apps/api/core';
import { invoke } from './ipc';

/**
 * Asks the backend for a visualizer frame 60 times a second while audio plays. A second call
 * replaces the first receiver. The layout is `VisualFrame::to_bytes` in `audio-engine`.
 */
export async function startVisualizer(onFrame: (bytes: ArrayBuffer) => void): Promise<void> {
  await invoke('start_visualizer', { frames: new Channel<ArrayBuffer>(onFrame) });
}

export function stopVisualizer(): Promise<void> {
  return invoke('stop_visualizer');
}
