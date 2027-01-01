import type { Translations } from '../../../i18n';
import type { ExternalToolsStatus, ToolId, ToolSource, ToolStatus } from '../../../types/tools';

/**
 * The oldest version of a tool that works, as shown in the "too old" notice. Mirrors `DENO_MIN_VERSION`
 * (enabled in yt-dlp by default) and `YTDLP_MIN_VERSION` (has the JS runtime options) in the backend.
 */
export const TOOL_MIN_VERSIONS: Record<ToolId, string> = { deno: '2.3', yt_dlp: '2025.11.12' };

/** What a tool offers: its own copy, a newer one, or `null` when the app-managed copy is current. */
export function toolAction(tool: ToolStatus): 'install' | 'update' | null {
  if (!tool.has_managed_copy) return 'install';
  return tool.update_available || !tool.meets_min_version ? 'update' : null;
}

/** Display name of the JS runtime that yt-dlp is given (`deno` / `node` from the backend). */
export function jsRuntimeLabel(name: string): string {
  if (name === 'deno') return 'Deno';
  if (name === 'node') return 'Node.js';
  return name;
}

/** Short label for where the tool in use comes from (tool cards and the Providers status line). */
export function toolSourceLabel(source: ToolSource, { tools: t }: Translations): string {
  return { managed: t.sourceManaged, system: t.sourceSystem, missing: t.sourceMissing }[source];
}

/** Whether YouTube is held back by a missing yt-dlp or JavaScript runtime. */
export function youtubeNeedsTools(toolsStatus: ExternalToolsStatus | null | undefined): boolean {
  return Boolean(toolsStatus && (!toolsStatus.yt_dlp.available || !toolsStatus.js_runtime));
}
