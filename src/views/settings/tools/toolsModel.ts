import type { Tone } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ExternalToolsStatus, ToolId, ToolSource, ToolStatus } from '../../../types/tools';

/**
 * The oldest version of a tool that works, as shown in the "too old" notice. Mirrors `DENO_MIN_VERSION`
 * (enabled in yt-dlp by default) and `YTDLP_MIN_VERSION` (has the JS runtime options) in the backend.
 */
export const TOOL_MIN_VERSIONS: Record<ToolId, string> = { deno: '2.3', yt_dlp: '2025.11.12' };

export type ToolPrimaryAction =
  /** Download the app-managed copy; `emphasis` is false when a working system copy exists. */
  | { kind: 'install'; emphasis: boolean }
  | { kind: 'update' }
  | null;

/** The main button of a tool card, or `null` when the app-managed copy is current. */
export function toolPrimaryAction(tool: ToolStatus): ToolPrimaryAction {
  if (tool.has_managed_copy) {
    return tool.update_available || !tool.meets_min_version ? { kind: 'update' } : null;
  }
  const working = tool.available && tool.meets_min_version;
  return { kind: 'install', emphasis: !working };
}

/** Badge colour for where the copy in use comes from. */
export const TOOL_SOURCE_TONES: Record<ToolSource, Tone> = { managed: 'cyan', system: 'purple', missing: 'amber' };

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
