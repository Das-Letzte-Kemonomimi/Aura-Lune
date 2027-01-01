import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { setSetting } from '../api/settings';
import {
  TOOL_INSTALL_PROGRESS_EVENT,
  checkToolUpdates,
  getToolsStatus,
  installTool,
  removeTool,
} from '../api/tools';
import type { ExternalToolsStatus, ToolId, ToolInstallProgress } from '../types/tools';
import { notifyProvidersChanged } from './useProvidersConfig';
import { useShallowMemo } from './useShallowMemo';
import { useTauriEvent } from './useTauriEvent';
import { useToolsUpdated } from './useToolsUpdated';
import { toolsStatusStore } from '../state/settingsData';
import { useSnapshot } from '../state/snapshotStore';

/** Product names; not translated. */
export const TOOL_LABELS: Record<ToolId, string> = { yt_dlp: 'yt-dlp', deno: 'Deno' };

/**
 * State and actions for Settings → External tools: the yt-dlp and Deno copies in use,
 * one-click install/update/remove of the app-managed copies, download progress, the
 * daily auto-update toggle and a manual update check.
 */
export function useExternalTools() {
  // The last known status shows at once; the refresh on mount only updates it.
  const status = useSnapshot(toolsStatusStore);
  const [isLoading, setIsLoading] = useState(true);
  const [busyTool, setBusyTool] = useState<ToolId | null>(null);
  const [progress, setProgress] = useState<ToolInstallProgress | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Shows the status an action answers with, or its error. Resolves to whether it worked. */
  const run = useCallback(async (action: () => Promise<ExternalToolsStatus>): Promise<boolean> => {
    setError(null);
    try {
      toolsStatusStore.set(await action());
      return true;
    } catch (e: unknown) {
      setError(errorMessage(e));
      return false;
    }
  }, []);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    await run(getToolsStatus);
    setIsLoading(false);
  }, [run]);
  useEffect(() => void refresh(), [refresh]);

  useTauriEvent<ToolInstallProgress>(TOOL_INSTALL_PROGRESS_EVENT, setProgress);
  useToolsUpdated();

  const change = useCallback(
    async (tool: ToolId, action: (tool: ToolId) => Promise<ExternalToolsStatus>) => {
      setBusyTool(tool);
      setProgress(null);
      const isDone = await run(() => action(tool));
      // Provider limitations (the YouTube banner) depend on the tools in use.
      if (isDone) notifyProvidersChanged();
      setBusyTool(null);
      setProgress(null);
      return isDone;
    },
    [run],
  );
  const install = useCallback((tool: ToolId) => change(tool, installTool), [change]);
  const remove = useCallback((tool: ToolId) => change(tool, removeTool), [change]);

  const checkUpdates = useCallback(async () => {
    setIsChecking(true);
    await run(checkToolUpdates);
    setIsChecking(false);
  }, [run]);

  const setAutoUpdate = useCallback(async (autoUpdate: boolean) => {
    const show = (isOn: boolean) => toolsStatusStore.set((prev) => prev && { ...prev, auto_update: isOn });
    setError(null);
    show(autoUpdate);
    try {
      await setSetting('tools_auto_update', String(autoUpdate));
    } catch (e: unknown) {
      show(!autoUpdate);
      setError(errorMessage(e));
    }
  }, []);

  return useShallowMemo({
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
  });
}

/** Download percentage for the tool being installed, or `null` when the size is unknown. */
export function installPercent(progress: ToolInstallProgress | null, tool: ToolId): number | null {
  if (!progress || progress.tool !== tool || !progress.total) return null;
  return Math.min(100, Math.floor((progress.downloaded / progress.total) * 100));
}
