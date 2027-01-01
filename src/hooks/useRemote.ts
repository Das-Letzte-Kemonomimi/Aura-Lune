import { useCallback, useState } from 'react';
import { errorMessage } from '../api/ipc';
import { useLoad } from './useLoad';

export interface RemoteState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * The value behind `key`, which the backend has to work out; nothing while the key is `null`. The
 * value of an older key is never shown for a new one. `load` is told how often `reload` was called
 * for this key. `known` is shown on the first render.
 */
export function useRemote<T>(
  key: string | null,
  load: (reloads: number) => Promise<T>,
  known?: T,
): RemoteState<T> {
  const [request, setRequest] = useState({ key, reloads: 0 });
  if (request.key !== key) setRequest({ key, reloads: 0 });
  const [answer, setAnswer] = useState<{ request: object; data: T | null; error: string | null } | null>(() =>
    known === undefined ? null : { request, data: known, error: null },
  );

  useLoad(
    request.key === null ? null : `${request.reloads}|${request.key}`,
    () => load(request.reloads),
    (data) => setAnswer({ request, data, error: null }),
    (e) => setAnswer({ request, data: null, error: errorMessage(e) }),
  );

  const reload = useCallback(() => setRequest((current) => ({ ...current, reloads: current.reloads + 1 })), []);
  const current = answer?.request === request ? answer : null;
  return {
    data: current?.data ?? null,
    loading: request.key !== null && current === null,
    error: current?.error ?? null,
    reload,
  };
}
