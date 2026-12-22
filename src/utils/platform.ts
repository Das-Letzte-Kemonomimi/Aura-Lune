import { useSyncExternalStore } from 'react';
import { MEDIA_ORIGIN_UNIX } from './mediaUrl';

/** Platform capabilities exposed by Rust (`src-tauri/src/platform/mod.rs`). */
export interface PlatformCapabilities {
  platform: 'linux' | 'windows' | 'macos' | string;
  audio_backend_label: string;
  media_controls_label: string;
  supports_card_profiles: boolean;
  supports_bluetooth_codecs: boolean;
  supports_waybar_ipc: boolean;
  supports_fifo_ipc: boolean;
  media_origin: string;
}

export const DEFAULT_PLATFORM_CAPABILITIES: PlatformCapabilities = {
  platform: 'linux',
  audio_backend_label: 'PipeWire',
  media_controls_label: 'MPRIS v2 D-Bus',
  supports_card_profiles: true,
  supports_bluetooth_codecs: true,
  supports_waybar_ipc: true,
  supports_fifo_ipc: true,
  media_origin: MEDIA_ORIGIN_UNIX,
};

let currentCapabilities: PlatformCapabilities = DEFAULT_PLATFORM_CAPABILITIES;
const listeners = new Set<() => void>();

/** Updates the cached platform capabilities and notifies subscribed React components. */
export function setPlatformCapabilities(caps: PlatformCapabilities): void {
  currentCapabilities = caps;
  for (const listener of listeners) {
    listener();
  }
}

/** Returns the latest known platform capabilities (falling back to Linux defaults before IPC completes). */
export function getPlatformCapabilities(): PlatformCapabilities {
  return currentCapabilities;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook subscribing to backend-reported platform capabilities. */
export function usePlatformCapabilities(): PlatformCapabilities {
  return useSyncExternalStore(subscribe, getPlatformCapabilities, () => DEFAULT_PLATFORM_CAPABILITIES);
}
