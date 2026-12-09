import type { Tone } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import type { ExternalToolsStatus, ToolSource, ToolStatus } from '../../../types/tools';

/** Lowest Deno release yt-dlp enables by default (mirrors `DENO_MIN_VERSION` in the backend). */
export const DENO_MIN_VERSION_LABEL = '2.3';

/** First yt-dlp release with the JS runtime options (mirrors `YTDLP_MIN_VERSION` in the backend). */
export const YTDLP_MIN_VERSION_LABEL = '2025.11.12';

/** The oldest version of a tool that works, as shown in the "too old" notice. */
export function toolMinVersionLabel(id: ToolStatus['id']): string {
  return id === 'deno' ? DENO_MIN_VERSION_LABEL : YTDLP_MIN_VERSION_LABEL;
}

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
export function toolSourceTone(source: ToolSource): Tone {
  switch (source) {
    case 'managed':
      return 'cyan';
    case 'system':
      return 'purple';
    case 'missing':
      return 'amber';
  }
}

/** Display name of the JS runtime that yt-dlp is given (`deno` / `node` from the backend). */
export function jsRuntimeLabel(name: string): string {
  if (name === 'deno') return 'Deno';
  if (name === 'node') return 'Node.js';
  return name;
}

/** Short label for where the tool in use comes from (tool cards and the Providers status line). */
export function toolSourceLabel(source: ToolSource, loc: Translations): string {
  switch (source) {
    case 'managed':
      return loc.tools.sourceManaged;
    case 'system':
      return loc.tools.sourceSystem;
    case 'missing':
      return loc.tools.sourceMissing;
  }
}

/** Whether YouTube is held back by a missing yt-dlp or JavaScript runtime. */
export function youtubeNeedsTools(toolsStatus: ExternalToolsStatus | null | undefined): boolean {
  return Boolean(toolsStatus && (!toolsStatus.yt_dlp.available || !toolsStatus.js_runtime));
}
