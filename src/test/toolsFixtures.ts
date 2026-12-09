import type { ExternalToolsStatus, ToolSource, ToolStatus } from '../types/tools';

/** A `ToolStatus` for tests: `source` decides availability, the managed flag and the path. */
export function toolStatus(id: ToolStatus['id'], source: ToolSource, overrides: Partial<ToolStatus> = {}): ToolStatus {
  const binary = id === 'yt_dlp' ? 'yt-dlp' : 'deno';
  return {
    id,
    source,
    available: source !== 'missing',
    version: source === 'missing' ? null : id === 'yt_dlp' ? '2026.12.06' : '2.9.8',
    executable_path:
      source === 'managed' ? `/data/bin/${binary}` : source === 'system' ? `/usr/bin/${binary}` : null,
    has_managed_copy: source === 'managed',
    meets_min_version: source !== 'missing',
    update_available: false,
    ...overrides,
  };
}

/** An `ExternalToolsStatus` for tests; the JS runtime follows the Deno copy unless overridden. */
export function toolsStatus(
  ytdlp: ToolSource,
  deno: ToolSource,
  overrides: Partial<ExternalToolsStatus> = {},
): ExternalToolsStatus {
  const denoStatus = toolStatus('deno', deno);
  return {
    yt_dlp: toolStatus('yt_dlp', ytdlp),
    deno: denoStatus,
    js_runtime: denoStatus.executable_path ? { name: 'deno', path: denoStatus.executable_path } : null,
    auto_update: true,
    last_update_check_ms: null,
    ...overrides,
  };
}
