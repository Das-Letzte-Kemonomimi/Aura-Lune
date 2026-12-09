import { notifyToolMissing, type IpcErrorCode } from '../api/ipc';
import { useTauriEvent } from './useTauriEvent';

/** Backend playback error event (GStreamer), emitted by the playback ticker. */
export const PLAYBACK_ERROR_EVENT = 'auralune://playback-error';

interface PlaybackErrorPayload {
  message: string;
  /** `CommandError` code when the error came from a command path (e.g. auto-advance). */
  code?: IpcErrorCode;
}

/**
 * Shows backend playback errors as error messages (toast). A missing yt-dlp or Deno goes to
 * `useToolMissingToasts` instead, whose toast opens Settings → External tools.
 */
export function usePlaybackErrorToasts(showMessage: (text: string, isError?: boolean) => void): void {
  useTauriEvent<PlaybackErrorPayload>(PLAYBACK_ERROR_EVENT, (payload) => {
    if (!payload?.message) return;
    if (payload.code === 'tool_missing') {
      notifyToolMissing(payload.message);
      return;
    }
    showMessage(payload.message, true);
  });
}
