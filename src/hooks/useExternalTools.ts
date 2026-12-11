import { useCallback, useEffect, useMemo, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { setSetting } from '../api/settings';
import {
  TOOL_INSTALL_PROGRESS_EVENT,
  TOOLS_UPDATED_EVENT,
  checkToolUpdates,
  getToolsStatus,
  installTool,
  removeTool,
} from '../api/tools';
import type { ExternalToolsStatus, ToolId, ToolInstallProgress } from '../types/tools';
import { notifyProvidersChanged } from './useProvidersConfig';
import { useTauriEvent } from './useTauriEvent';
import { toolsStatusStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';

/** Product names; not translated. */
export const TOOL_LABELS: Record<ToolId, string> = { yt_dlp: 'yt-dlp', deno: 'Deno' };

/** Token no `useProvidersConfig` instance owns, so every instance refreshes. */
const TOOLS_SOURCE_TOKEN = 0;

export interface UseExternalToolsOptions {
  enabled?: boolean;
  /** Called after a successful install or removal with the tool and its new status. */
  onChanged?: (tool: ToolId, status: ExternalToolsStatus, change: 'installed' | 'removed') => void;
}

/**
 * State and actions for Settings → External tools: the yt-dlp and Deno copies in use,
 * one-click install/update/remove of the app-managed copies, download progress, the
 * daily auto-update toggle and a manual update check.
 */
export function useExternalTools({ enabled = true, onChanged }: UseExternalToolsOptions = {}) {
  // The last known status shows at once; the refresh on mount only updates it.
  const status = useSnapshot(toolsStatusStore);
  const [isLoading, setIsLoading] = useState(enabled);
  const [busyTool, setBusyTool] = useState<ToolId | null>(null);
  const [progress, setProgress] = useState<ToolInstallProgress | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      const next = await getToolsStatus();
      if (next) toolsStatusStore.set(next);
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  useTauriEvent<ToolInstallProgress>(
    TOOL_INSTALL_PROGRESS_EVENT,
    (payload) => setProgress(payload),
    enabled,
  );
  // A background auto-update replaced a managed copy.
  useTauriEvent<ExternalToolsStatus>(TOOLS_UPDATED_EVENT, (next) => toolsStatusStore.set(next), enabled);

  const runChange = useCallback(
    async (tool: ToolId, change: 'installed' | 'removed') => {
      setBusyTool(tool);
      setProgress(null);
      setError(null);
      try {
        const next = change === 'installed' ? await installTool(tool) : await removeTool(tool);
        toolsStatusStore.set(next);
        // Provider limitations (the YouTube banner) depend on the tools in use.
        notifyProvidersChanged(TOOLS_SOURCE_TOKEN);
        onChanged?.(tool, next, change);
        return true;
      } catch (e: unknown) {
        setError(errorMessage(e));
        return false;
      } finally {
        setBusyTool(null);
        setProgress(null);
      }
    },
    [onChanged],
  );

  const install = useCallback((tool: ToolId) => runChange(tool, 'installed'), [runChange]);
  const remove = useCallback((tool: ToolId) => runChange(tool, 'removed'), [runChange]);

  const checkUpdates = useCallback(async () => {
    setIsChecking(true);
    setError(null);
    try {
      toolsStatusStore.set(await checkToolUpdates());
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setIsChecking(false);
    }
  }, []);

  const setAutoUpdate = useCallback(async (autoUpdate: boolean) => {
    setError(null);
    toolsStatusStore.set((prev) => prev && { ...prev, auto_update: autoUpdate });
    try {
      await setSetting('tools_auto_update', String(autoUpdate));
    } catch (e: unknown) {
      toolsStatusStore.set((prev) => prev && { ...prev, auto_update: !autoUpdate });
      setError(errorMessage(e));
    }
  }, []);

  return useMemo(
    () => ({
      status,
      isLoading,
      busyTool,
      progress,
      isChecking,
      error,
      refresh,
      install,
      remove,
      checkUpdates,
      setAutoUpdate,
    }),
    [status, isLoading, busyTool, progress, isChecking, error, refresh, install, remove, checkUpdates, setAutoUpdate],
  );
}

/** Download percentage for the tool being installed, or `null` when the size is unknown. */
export function installPercent(progress: ToolInstallProgress | null, tool: ToolId): number | null {
  if (!progress || progress.tool !== tool || !progress.total) return null;
  return Math.min(100, Math.floor((progress.downloaded / progress.total) * 100));
}
