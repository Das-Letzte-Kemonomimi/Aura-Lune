import { invoke } from './ipc';
import type { ExternalToolsStatus, ToolId } from '../types/tools';

export const TOOL_INSTALL_PROGRESS_EVENT = 'auralune://tool-install-progress';
export const TOOLS_UPDATED_EVENT = 'auralune://tools-updated';

export function getToolsStatus(): Promise<ExternalToolsStatus> {
  return invoke<ExternalToolsStatus>('tools_get_status');
}

/** Installs the latest release of `tool`, or updates the app-managed copy. */
export function installTool(tool: ToolId): Promise<ExternalToolsStatus> {
  return invoke<ExternalToolsStatus>('tools_install', { tool });
}

/** Removes the app-managed copy of `tool`; a system install stays in use. */
export function removeTool(tool: ToolId): Promise<ExternalToolsStatus> {
  return invoke<ExternalToolsStatus>('tools_remove', { tool });
}

/** Checks GitHub for newer releases of the app-managed tools (installs nothing). */
export function checkToolUpdates(): Promise<ExternalToolsStatus> {
  return invoke<ExternalToolsStatus>('tools_check_updates');
}
