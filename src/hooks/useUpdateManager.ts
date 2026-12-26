import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { BuildInfo, PreviousRelease, UpdateInfo, UpdateProgress } from '../types/updates';
import { setMediaOrigin } from '../utils/mediaUrl';
import { setPlatformCapabilities } from '../utils/platform';
import { useTauriEvent } from './useTauriEvent';

export const UPDATE_CHECKED_EVENT = 'auralune://update-checked';
export const UPDATE_PROGRESS_EVENT = 'auralune://update-progress';

/**
 * App update state. The backend checks in the background (start-up + every 6 h) and sends every
 * result as an event; a manual "Check now" forces a request. Installation is available only for the
 * AppImage from `install.sh` (`info.can_install`).
 */
export function useUpdateManager() {
  const [buildInfo, setBuildInfo] = useState<BuildInfo | null>(null);
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  /** The older version that is being installed or waits for a restart; `null` for an update. */
  const [previousVersion, setPreviousVersion] = useState<string | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skippedVersion, setSkippedVersion] = useState<string | null>(null);
  const [autoCheckEnabled, setAutoCheckEnabled] = useState(true);

  useEffect(() => {
    let cancelled = false;
    invoke<BuildInfo>('get_build_info')
      .then((b) => {
        if (cancelled) return;
        if (b.capabilities) {
          setPlatformCapabilities(b.capabilities);
          setMediaOrigin(b.capabilities.media_origin);
        }
        setBuildInfo(b);
      })
      .catch((e: unknown) => console.warn('Failed to read build info:', errorMessage(e)));
    invoke<UpdateInfo | null>('get_cached_update_info')
      .then((cached) => !cancelled && cached && setInfo(cached))
      .catch((e: unknown) => console.warn('Failed to read cached update info:', errorMessage(e)));
    getSetting('update_skipped_version')
      .then((v) => !cancelled && setSkippedVersion(v || null))
      .catch((e: unknown) => console.warn('Failed to read update_skipped_version:', errorMessage(e)));
    getSetting('update_check_enabled')
      .then((v) => !cancelled && setAutoCheckEnabled(v !== 'false'))
      .catch((e: unknown) => console.warn('Failed to read update_check_enabled:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, []);

  useTauriEvent<UpdateInfo>(UPDATE_CHECKED_EVENT, setInfo);
  useTauriEvent<UpdateProgress>(UPDATE_PROGRESS_EVENT, setProgress, installing);

  const checkNow = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      setInfo(await invoke<UpdateInfo>('check_for_update', { force: true }));
    } catch (e: unknown) {
      setError(errorMessage(e));
    } finally {
      setChecking(false);
    }
  }, []);

  const installRunning = useRef(false);
  const runInstall = useCallback(async (older: string | null, start: () => Promise<void>) => {
    if (installRunning.current) return;
    installRunning.current = true;
    setInstalling(true);
    setPreviousVersion(older);
    setProgress(null);
    setError(null);
    try {
      await start();
      setInstalled(true);
    } catch (e: unknown) {
      setPreviousVersion(null);
      setError(errorMessage(e));
    } finally {
      installRunning.current = false;
      setInstalling(false);
    }
  }, []);

  const install = useCallback(() => runInstall(null, () => invoke<void>('install_update')), [runInstall]);

  const installPrevious = useCallback(
    (version: string) => runInstall(version, () => invoke<void>('install_previous_version', { version })),
    [runInstall],
  );

  /** The version to go back to, `null` when there is none and `undefined` after an error. */
  const findPrevious = useCallback(async () => {
    setError(null);
    try {
      return (await invoke<PreviousRelease | null>('find_previous_version'))?.version ?? null;
    } catch (e: unknown) {
      setError(errorMessage(e));
      return undefined;
    }
  }, []);

  const restart = useCallback(async () => {
    setError(null);
    try {
      await invoke<void>('restart_after_update');
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }, []);

  const skip = useCallback(async () => {
    const version = info?.latest_version;
    if (!version) return;
    setSkippedVersion(version);
    try {
      await setSetting('update_skipped_version', version);
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }, [info?.latest_version]);

  const setAutoCheck = useCallback(async (enabled: boolean) => {
    setAutoCheckEnabled(enabled);
    try {
      await setSetting('update_check_enabled', String(enabled));
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }, []);

  const isSkipped = !!info?.latest_version && info.latest_version === skippedVersion;
  /** Header badge: a new version (not skipped), or one downloaded and waiting for a restart. */
  const hasUpdate = installed || (!!info?.available && !isSkipped);

  return {
    buildInfo,
    info,
    checking,
    installing,
    installed,
    previousVersion,
    progress,
    error,
    isSkipped,
    hasUpdate,
    autoCheckEnabled,
    checkNow,
    install,
    findPrevious,
    installPrevious,
    restart,
    skip,
    setAutoCheck,
  };
}

export type UpdateManager = ReturnType<typeof useUpdateManager>;
