import { useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { setHostActivity, type HostActivity } from '../state/windowActivity';
import { useTauriEvent } from './useTauriEvent';

/** Keeps `state/windowActivity` in step with the backend. Used once, by the shell. */
export function useWindowActivitySync(): void {
  const isReported = useRef(false);
  useTauriEvent<HostActivity>('auralune://window-activity', (activity) => {
    isReported.current = true;
    setHostActivity(activity);
  });

  // The window may have changed before the page listened, or the page was reloaded.
  useEffect(() => {
    invoke<HostActivity | undefined>('get_window_activity')
      .then((activity) => {
        // An event that came first is newer than this answer.
        if (activity && !isReported.current) setHostActivity(activity);
      })
      .catch((e: unknown) => console.warn('Failed to read the window activity:', errorMessage(e)));
  }, []);
}
