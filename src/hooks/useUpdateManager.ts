import { useEffect, useRef, useState } from 'react';
import { errorMessage, invoke, logFailure } from '../api/ipc';
import { restoreSetting, setSetting } from '../api/settings';
import type { BuildInfo, PreviousRelease, UpdateInfo, UpdateProgress } from '../types/updates';
import { setMediaOrigin } from '../utils/mediaUrl';
import { setPlatformCapabilities } from '../utils/platform';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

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
    invoke<BuildInfo>('get_build_info')
      .then((build) => {
        if (build.capabilities) {
          setPlatformCapabilities(build.capabilities);
          setMediaOrigin(build.capabilities.media_origin);
        }
        setBuildInfo(build);
      })
      .catch(logFailure('Failed to read build info'));
    invoke<UpdateInfo | null>('get_cached_update_info')
      .then((cached) => cached && setInfo(cached))
      .catch(logFailure('Failed to read cached update info'));
    void restoreSetting('update_skipped_version', (version) => setSkippedVersion(version || null));
    void restoreSetting('update_check_enabled', (enabled) => setAutoCheckEnabled(enabled !== 'false'));
  }, []);

  useTauriEvent<UpdateInfo>('auralune://update-checked', setInfo);
  useTauriEvent<UpdateProgress>('auralune://update-progress', setProgress, installing);

  /** Runs a step and shows why it failed. Answers `undefined` after an error. */
  const run = async <T>(step: () => Promise<T>): Promise<T | undefined> => {
    setError(null);
    try {
      return await step();
    } catch (e: unknown) {
      setError(errorMessage(e));
      return undefined;
    }
  };

  const checkNow = useStableCallback(async () => {
    setChecking(true);
    await run(async () => setInfo(await invoke<UpdateInfo>('check_for_update', { force: true })));
    setChecking(false);
  });

  const installRunning = useRef(false);
  const runInstall = async (older: string | null, start: () => Promise<unknown>) => {
    if (installRunning.current) return;
    installRunning.current = true;
    setInstalling(true);
    setPreviousVersion(older);
    setProgress(null);
    const isInstalled = await run(async () => {
      await start();
      return true;
    });
    if (isInstalled) setInstalled(true);
    else setPreviousVersion(null);
    installRunning.current = false;
    setInstalling(false);
  };
  const install = useStableCallback(() => runInstall(null, () => invoke('install_update')));
  const installPrevious = useStableCallback((version: string) =>
    runInstall(version, () => invoke('install_previous_version', { version })),
  );

  /** The version to go back to, `null` when there is none and `undefined` after an error. */
  const findPrevious = useStableCallback(() =>
    run(async () => (await invoke<PreviousRelease | null>('find_previous_version'))?.version ?? null),
  );

  const restart = useStableCallback(async () => {
    await run(() => invoke('restart_after_update'));
  });

  const latestVersion = info?.latest_version;
  const skip = useStableCallback(async () => {
    if (!latestVersion) return;
    setSkippedVersion(latestVersion);
    await run(() => setSetting('update_skipped_version', latestVersion));
  });

  const setAutoCheck = useStableCallback(async (enabled: boolean) => {
    setAutoCheckEnabled(enabled);
    await run(() => setSetting('update_check_enabled', String(enabled)));
  });

  const isSkipped = Boolean(latestVersion) && latestVersion === skippedVersion;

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
    /** Header badge: a new version (not skipped), or one downloaded and waiting for a restart. */
    hasUpdate: installed || (info?.available === true && !isSkipped),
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
