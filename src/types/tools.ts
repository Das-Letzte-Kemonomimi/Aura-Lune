/** App-managed external tools (`commands/tools` in the backend). */
export type ToolId = 'yt_dlp' | 'deno';

/** Where the copy in use comes from. */
export type ToolSource = 'managed' | 'system' | 'missing';

export interface ToolStatus {
  id: ToolId;
  source: ToolSource;
  available: boolean;
  version: string | null;
  executable_path: string | null;
  has_managed_copy: boolean;
  /** `false` when the version is too old to work (Deno < 2.3) or could not be read. */
  meets_min_version: boolean;
  /** A newer release exists for the managed copy (from the last update check). */
  update_available: boolean;
}

export interface JsRuntimeStatus {
  /** `deno` or `node`. */
  name: string;
  path: string;
}

export interface ExternalToolsStatus {
  yt_dlp: ToolStatus;
  deno: ToolStatus;
  /** The JS runtime passed to yt-dlp, if any. */
  js_runtime: JsRuntimeStatus | null;
  auto_update: boolean;
  last_update_check_ms: number | null;
}

/** Payload of `auralune://tool-install-progress`. */
export interface ToolInstallProgress {
  tool: ToolId;
  downloaded: number;
  total: number | null;
}
