import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import { useTauriEvent } from '../../../hooks/useTauriEvent';
import { currentPositionMs } from '../../../state/livePlayback';
import type {
  StemProject,
  StemChannel,
  StemProjectMix,
  ChannelMixSetting,
  StemProjectProgressPayload,
} from '../../../types/analysis';
import { fmt } from '../../../utils/fmt';

export interface UseStemProjectStudioOptions {
  projectId: number | null;
  isOpen: boolean;
  isPlaying: boolean;
  currentTimeMs: number;
  /** The library track that is playing. */
  playingTrackId: number | null;
  /** The stem project that is playing. */
  playingProjectId: number | null;
  loc: Translations;
}

/** The data, engine sync and export of one opened stem project. */
export function useStemProjectStudio({
  projectId,
  isOpen,
  isPlaying,
  currentTimeMs,
  playingTrackId,
  playingProjectId,
  loc,
}: UseStemProjectStudioOptions) {
  const [project, setProject] = useState<StemProject | null>(null);
  const [channels, setChannels] = useState<StemChannel[]>([]);
  const [masterVolume, setMasterVolume] = useState<number>(1.0);
  const [mixes, setMixes] = useState<StemProjectMix[]>([]);
  const [activeMixName, setActiveMixName] = useState<string>('Default (0 dB)');
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isOriginalMode, setIsOriginalMode] = useState<boolean>(false);
  const autoLoadedProjectIdRef = useRef<number | null>(null);
  const channelsRef = useRef<StemChannel[]>(channels);
  const masterVolumeRef = useRef(masterVolume);
  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const exportNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    masterVolumeRef.current = masterVolume;
  }, [masterVolume]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (exportNoticeTimerRef.current !== null) {
        window.clearTimeout(exportNoticeTimerRef.current);
        exportNoticeTimerRef.current = null;
      }
    };
  }, []);

  // Fetch the project data
  const fetchProjectData = useCallback(async () => {
    if (!projectId) return;
    const reqId = ++fetchSeqRef.current;
    const targetProjectId = projectId;
    setError(null);
    try {
      const [p, m] = await Promise.all([
        invoke<StemProject | null>('get_stem_project', { projectId: targetProjectId }),
        invoke<StemProjectMix[]>('get_stem_project_mixes', { projectId: targetProjectId }),
      ]);
      if (!isMountedRef.current || fetchSeqRef.current !== reqId) return;
      if (p) {
        channelsRef.current = p.channels;
        setProject(p);
        setChannels(p.channels);
        setMixes(m);
        if (p.active_mix_name) {
          setActiveMixName(p.active_mix_name);
        }
      }
    } catch (err: unknown) {
      if (!isMountedRef.current || fetchSeqRef.current !== reqId) return;
      setError(errorMessage(err));
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    if (isOpen && projectId) {
      queueMicrotask(() => {
        if (active) {
          void fetchProjectData();
        }
      });
    }
    return () => {
      active = false;
    };
  }, [isOpen, projectId, fetchProjectData]);

  // Listen for the project separation progress
  useTauriEvent<StemProjectProgressPayload>(
    'auralune://stem-project-progress',
    (payload) => {
      if (payload.project_id !== projectId) return;
      if (payload.status === 'ready') {
        void fetchProjectData();
        return;
      }
      setProject((prev) => (prev ? { ...prev, status: payload.status, progress: payload.progress } : null));
      if (payload.status === 'failed') setError(payload.message);
    },
    isOpen && !!projectId,
  );

  // Sync the mix to the audio pipeline
  const applyMixToEngine = useCallback(
    async (updatedChannels: StemChannel[], masterVol: number) => {
      try {
        await invoke('apply_stem_project_mix', {
          channels: updatedChannels,
          masterVolume: masterVol,
        });
      } catch (err: unknown) {
        console.error('Failed to sync the mix:', errorMessage(err));
      }
    },
    []
  );

  const projectTrackId = project?.id === projectId ? project?.track_id : undefined;
  const isProjectSongPlaying =
    (projectId !== null && playingProjectId === projectId) ||
    (projectTrackId !== undefined && playingTrackId === projectTrackId);

  // Switch to the stem mix in real time
  const switchToStems = useCallback(
    async (startPlaying?: boolean) => {
      if (!projectId) return;
      try {
        await invoke('load_stem_project', {
          projectId,
          masterVolume,
          // The position of another song means nothing here. Not null: the host would use its own position then.
          seekPositionMs: isProjectSongPlaying ? currentPositionMs(currentTimeMs) : 0,
          startPlaying: startPlaying ?? isPlaying,
        });
        setIsOriginalMode(false);
        // The host loads the channels as they were created, not as they are mixed on screen.
        await applyMixToEngine(channelsRef.current, masterVolumeRef.current);
      } catch (err: unknown) {
        setError(fmt(loc.stems.errLoadStems, errorMessage(err)));
      }
    },
    [projectId, masterVolume, currentTimeMs, isPlaying, isProjectSongPlaying, applyMixToEngine, loc]
  );

  // Switch to the original track in real time (A/B)
  const switchToOriginal = useCallback(async () => {
    try {
      await invoke('restore_original_track');
      setIsOriginalMode(true);
    } catch (err: unknown) {
      setError(fmt(loc.stems.errRestoreTrack, errorMessage(err)));
    }
  }, [loc]);

  // Return to the original track before the studio closes; a failure must not keep it open
  const restoreOriginal = useCallback(async () => {
    try {
      await invoke('restore_original_track');
    } catch (err: unknown) {
      console.warn('Failed to restore the original track:', errorMessage(err));
    }
  }, []);

  // Load the stems live automatically once per opened project when ready
  useEffect(() => {
    if (!isOpen) {
      autoLoadedProjectIdRef.current = null;
      return;
    }
    if (
      projectId &&
      project?.id === projectId &&
      project.status === 'ready' &&
      autoLoadedProjectIdRef.current !== projectId
    ) {
      autoLoadedProjectIdRef.current = projectId;
      void switchToStems(isPlaying);
    }
  }, [isOpen, projectId, project?.id, project?.status, switchToStems, isPlaying]);

  const updateChannels = useCallback(
    (nextMasterVolume: number, transform: (prev: StemChannel[]) => StemChannel[]) => {
      const updated = transform(channelsRef.current);
      channelsRef.current = updated;
      setChannels(updated);
      void applyMixToEngine(updated, nextMasterVolume);
    },
    [applyMixToEngine],
  );

  // Only the list: the stored project has the channels as they were created, not as they are mixed now
  const reloadMixes = async (targetProjectId: number) => {
    const seq = fetchSeqRef.current;
    const isCurrent = () => isMountedRef.current && fetchSeqRef.current === seq;
    try {
      const saved = await invoke<StemProjectMix[]>('get_stem_project_mixes', { projectId: targetProjectId });
      if (isCurrent()) setMixes(saved);
    } catch (err: unknown) {
      if (isCurrent()) setError(errorMessage(err));
    }
  };

  // Save the mix as a preset. Resolves `false` when nothing was saved.
  const saveMix = async (name: string) => {
    if (!projectId || !name.trim()) return false;
    try {
      const channelSettings: Record<string, ChannelMixSetting> = {};
      for (const ch of channels) {
        channelSettings[ch.id] = {
          volume: ch.volume,
          pan: ch.pan,
          mute: ch.mute,
          solo: ch.solo,
        };
      }

      const mixPayload: StemProjectMix = {
        project_id: projectId,
        name: name.trim(),
        is_default: false,
        channels: channelSettings,
        master_volume: masterVolume,
        updated_at: new Date().toISOString(),
      };

      await invoke('save_stem_project_mix', { mix: mixPayload });
      setActiveMixName(name.trim());
      setError(null);
      void reloadMixes(projectId);
      return true;
    } catch (err: unknown) {
      setError(fmt(loc.stems.errSaveMix, errorMessage(err)));
      return false;
    }
  };

  // Load a saved mix
  const loadMix = (mix: StemProjectMix) => {
    const nextMasterVol = mix.master_volume ?? 1.0;
    setActiveMixName(mix.name);
    setMasterVolume(nextMasterVol);
    updateChannels(nextMasterVol, (prev) =>
      prev.map((ch) => {
        const setting = mix.channels[ch.id];
        if (setting) {
          return {
            ...ch,
            volume: setting.volume,
            pan: setting.pan,
            mute: setting.mute,
            solo: setting.solo,
          };
        }
        return ch;
      }),
    );
  };

  // Export the whole project to ZIP
  const exportZip = async () => {
    if (!projectId || !project) return;
    try {
      const dest = await invoke<string | null>('pick_save_destination', {
        defaultName: `${project.title.replace(/\s+/g, '_')}_stems.zip`,
        extension: 'zip',
      });
      if (!dest || !isMountedRef.current) return;

      setExportNotice(loc.stems.creatingZip);
      await invoke('export_stem_project_zip', {
        projectId,
        exportPath: dest,
      });
      if (!isMountedRef.current) return;
      setExportNotice(fmt(loc.stems.exportedZipTo, dest));
      if (exportNoticeTimerRef.current !== null) {
        window.clearTimeout(exportNoticeTimerRef.current);
      }
      exportNoticeTimerRef.current = window.setTimeout(() => {
        exportNoticeTimerRef.current = null;
        if (isMountedRef.current) {
          setExportNotice(null);
        }
      }, 5000);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setError(fmt(loc.stems.errExportZip, errorMessage(err)));
      }
    }
  };

  return {
    project,
    channels,
    mixes,
    activeMixName,
    masterVolume,
    error,
    exportNotice,
    isOriginalMode,
    switchToStems,
    switchToOriginal,
    restoreOriginal,
    updateChannels,
    applyMixToEngine,
    setMasterVolume,
    saveMix,
    loadMix,
    exportZip,
  };
}
