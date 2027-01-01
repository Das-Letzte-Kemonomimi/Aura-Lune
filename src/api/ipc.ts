/**
 * The frontend's only entry point to the Tauri backend commands.
 *
 * - `invoke` accepts only command names registered in the backend (`CommandName`,
 *   generated from `src-tauri/src/lib.rs`): a typo or a removed command is a compile error.
 * - Every backend error is normalised to an `IpcError` with `code` and `message` fields,
 *   whether the command returns a `CommandError` (`{ code, message }`) or plain text.
 *   `String(err)` / `${err}` return the message alone, so existing UI messages do not change.
 *
 * oxlint blocks direct imports of `@tauri-apps/api/core` outside `src/api/`.
 */
import { invoke as tauriInvoke, type InvokeArgs } from '@tauri-apps/api/core';
import type { CommandName } from './commands.generated';

export type { CommandName };

/** Error categories returned by `CommandError` in the backend (`commands/error.rs`). */
const IPC_ERROR_CODES = [
  'storage',
  'engine',
  'io',
  'not_found',
  'validation',
  'network',
  // A required external tool (yt-dlp, Deno) is missing; offer Settings → External tools.
  'tool_missing',
  'internal',
  // The backend returned plain text or an unknown error shape.
  'unknown',
] as const;
export type IpcErrorCode = (typeof IPC_ERROR_CODES)[number];

export class IpcError extends Error {
  readonly code: IpcErrorCode;
  readonly command: string;

  constructor(command: string, code: IpcErrorCode, message: string) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
    this.command = command;
  }

  /** Keeps the old `String(err)` behaviour when the backend returned plain text. */
  override toString(): string {
    return this.message;
  }
}

/** Turns any error rejected by `invoke` into an `IpcError`. */
export function toIpcError(command: string, raw: unknown): IpcError {
  if (raw instanceof IpcError) return raw;
  const code = raw && typeof raw === 'object' && 'code' in raw ? raw.code : undefined;
  return new IpcError(command, IPC_ERROR_CODES.find((known) => known === code) ?? 'unknown', errorMessage(raw));
}

/**
 * Window event raised whenever a command fails because yt-dlp or Deno is missing.
 * The detail is the backend message; one app-level listener turns it into a toast
 * that opens Settings → External tools, so every feature that needs a tool gets the fix.
 */
export const TOOL_MISSING_EVENT = 'auralune:tool-missing';

declare global {
  interface WindowEventMap {
    [TOOL_MISSING_EVENT]: CustomEvent<string>;
  }
}

/** Announces a missing external tool (see `TOOL_MISSING_EVENT`). */
export function notifyToolMissing(message: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string>(TOOL_MISSING_EVENT, { detail: message }));
}

/** Calls a backend command. Rejects only with `IpcError`. */
export async function invoke<T = unknown>(command: CommandName, args?: InvokeArgs): Promise<T> {
  try {
    // Arguments are passed exactly as the caller gave them (no explicit `undefined`).
    return await (args === undefined ? tauriInvoke<T>(command) : tauriInvoke<T>(command, args));
  } catch (raw) {
    const error = toIpcError(command, raw);
    if (error.code === 'tool_missing') notifyToolMissing(error.message);
    throw error;
  }
}

/** A readable message from any caught error (for `catch (e: unknown)`). */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return String(error);
}

/** A `catch` handler for work the user need not hear about: only logs what failed. */
export function logFailure(what: string) {
  return (error: unknown): undefined => {
    console.warn(`${what}:`, errorMessage(error));
  };
}

/** Whether the error comes from the backend and has the given category. */
export function isIpcError(error: unknown, code?: IpcErrorCode): error is IpcError {
  return error instanceof IpcError && (code === undefined || error.code === code);
}

/** Opens an HTTPS URL in the host browser via the backend allowlist command. */
export async function openExternalUrl(url: string): Promise<void> {
  await invoke('open_external_url', { url });
}
