import { TOOLS_UPDATED_EVENT } from '../api/tools';
import { toolsStatusStore } from '../state/settingsData';
import type { ExternalToolsStatus } from '../types/tools';
import { useTauriEvent } from './useTauriEvent';

/** Keeps the known tools status current when a background auto-update replaces a managed copy. */
export function useToolsUpdated(enabled = true, onUpdated?: () => void): void {
  useTauriEvent<ExternalToolsStatus>(
    TOOLS_UPDATED_EVENT,
    (status) => {
      toolsStatusStore.set(status);
      onUpdated?.();
    },
    enabled,
  );
}
