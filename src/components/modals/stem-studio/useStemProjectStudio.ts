import { useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import { useTauriEvent } from '../../../hooks/useTauriEvent';
import { useTimedMessage } from '../../../hooks/useTimedMessage';
import { currentPositionMs } from '../../../state/livePlayback';
import type {
  StemProject,
  StemChannel,
  StemProjectMix,
  StemProjectLiveMix,
  StemProjectProgressPayload,
} from '../../../types/analysis';
import { fmt } from '../../../utils/fmt';

/** The mix every project starts with: all faders at 0 dB. It is not in the list of saved mixes. */
export const DEFAULT_MIX = 'Default (0 dB)';

export interface UseStemProjectStudioOptions {
  projectId: number;
  isPlaying: boolean;
  currentTimeMs: number;
  /** The library track that is playing. */
  playingTrackId: number | null;
  /** The stem project that is playing. */
  playingProjectId: number | null;
  loc: Translations;
}

const asUnity = (channel: StemChannel): StemChannel => ({ ...channel, volume: 0.75, pan: 0, mute: false, solo: false });

/** The data, engine sync and export of one opened stem project. */
export function useStemProjectStudio({
  projectId,
  isPlaying,
  currentTimeMs,
  playingTrackId,
  playingProjectId,
  loc,
}: UseStemProjectStudioOptions) {
  const [project, setProject] = useState<StemProject | null>(null);
  const [mix, setMix] = useState<StemProjectLiveMix>({ channels: [], master_volume: 1 });
  const [mixes, setMixes] = useState<StemProjectMix[]>([]);
  const [activeMixName, setActiveMixName] = useState(DEFAULT_MIX);
  const [error, setError] = useState<string | null>(null);
  const [exportNotice, showExportNotice] = useTimedMessage();
  const [isExporting, setIsExporting] = useState(false);
  const [isOriginalMode, setIsOriginalMode] = useState(false);
  /** Counted up to read the project, or its saved mixes, again. */
  const [projectReads, setProjectReads] = useState(0);
  const [mixReads, setMixReads] = useState(0);
  const autoLoadedProjectIdRef = useRef<number | null>(null);
  /** The mix on screen, for changes that come faster than renders. */
  const mixRef = useRef(mix);

  const showMix = (next: StemProjectLiveMix) => {
    mixRef.current = next;
    setMix(next);
  };

  useEffect(() => {
    let cancelled = false;
    setError(null);
    invoke<StemProject | null>('get_stem_project', { projectId })
      .then((loaded) => {
        if (cancelled || !loaded) return;
        setProject(loaded);
        showMix({ ...mixRef.current, channels: loaded.channels });
        if (loaded.active_mix_name) setActiveMixName(loaded.active_mix_name);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, projectReads]);

  // Read on their own: the stored project has the channels as they were created, not as they are mixed now.
  useEffect(() => {
    let cancelled = false;
    invoke<StemProjectMix[]>('get_stem_project_mixes', { projectId })
      .then((saved) => {
        if (!cancelled) setMixes(saved);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, projectReads, mixReads]);

  useTauriEvent<StemProjectProgressPayload>('auralune://stem-project-progress', (payload) => {
    if (payload.project_id !== projectId) return;
    if (payload.status === 'ready') {
      setProjectReads((n) => n + 1);
      return;
    }
    setProject((prev) => prev && { ...prev, status: payload.status, progress: payload.progress });
    if (payload.status === 'failed') setError(payload.message);
  });

  const applyMixToEngine = async () => {
    const { channels, master_volume: masterVolume } = mixRef.current;
    try {
      await invoke('apply_stem_project_mix', { channels, masterVolume });
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  };

  const openProject = project?.id === projectId ? project : null;
  const isProjectSongPlaying =
    playingProjectId === projectId || (playingTrackId !== null && playingTrackId === openProject?.track_id);

  /** Switches to the stem mix in real time. Resolves `false` when the stems cannot be loaded. */
  const switchToStems = async (startPlaying: boolean) => {
    try {
      await invoke('load_stem_project', {
        projectId,
        masterVolume: mixRef.current.master_volume,
        // The position of another song means nothing here. Not null: the host would use its own position then.
        seekPositionMs: isProjectSongPlaying ? currentPositionMs(currentTimeMs) : 0,
        startPlaying,
      });
      setIsOriginalMode(false);
      // The host loads the channels as they were created, not as they are mixed on screen.
      await applyMixToEngine();
      return true;
    } catch (err: unknown) {
      setError(fmt(loc.stems.errLoadStems, errorMessage(err)));
      return false;
    }
  };

  /** Switches to the original track in real time (A/B). */
  const switchToOriginal = async () => {
    try {
      await invoke('restore_original_track');
      setIsOriginalMode(true);
    } catch (err: unknown) {
      setError(fmt(loc.stems.errRestoreTrack, errorMessage(err)));
    }
  };

  // Loads the stems by itself once per opened project, as soon as they are ready.
  const readyProjectId = openProject?.status === 'ready' ? openProject.id : null;
  useEffect(() => {
    if (readyProjectId === null || autoLoadedProjectIdRef.current === readyProjectId) return;
    autoLoadedProjectIdRef.current = readyProjectId;
    void switchToStems(isPlaying);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs only when a project becomes ready, with the values of that moment
  }, [readyProjectId]);

  /** Changes the mix on screen and in the audio pipeline. */
  const changeMix = (change: (prev: StemProjectLiveMix) => StemProjectLiveMix) => {
    showMix(change(mixRef.current));
    void applyMixToEngine();
  };
  const changeChannels = (change: (channel: StemChannel) => StemChannel) =>
    changeMix((prev) => ({ ...prev, channels: prev.channels.map(change) }));
  const changeChannel = (id: string, change: (channel: StemChannel) => Partial<StemChannel>) =>
    changeChannels((channel) => (channel.id === id ? { ...channel, ...change(channel) } : channel));
  const resetToUnity = () => changeChannels(asUnity);

  /** Saves the mix as a preset. Resolves with the reason when that fails. */
  const saveMix = async (mixName: string): Promise<string | null> => {
    const { channels, master_volume } = mixRef.current;
    const saved: StemProjectMix = {
      project_id: projectId,
      name: mixName,
      is_default: false,
      channels: Object.fromEntries(
        channels.map(({ id, volume, pan, mute, solo }) => [id, { volume, pan, mute, solo }]),
      ),
      master_volume,
      updated_at: new Date().toISOString(),
    };
    try {
      await invoke('save_stem_project_mix', { mix: saved });
      setActiveMixName(mixName);
      setMixReads((n) => n + 1);
      return null;
    } catch (err: unknown) {
      return fmt(loc.stems.errSaveMix, errorMessage(err));
    }
  };

  /** Puts a saved mix, or the default one, on the faders. */
  const loadMix = (name: string) => {
    const saved = mixes.find((candidate) => candidate.name === name);
    setActiveMixName(name);
    if (!saved) {
      resetToUnity();
      return;
    }
    changeMix((prev) => ({
      channels: prev.channels.map((channel) => ({ ...channel, ...saved.channels[channel.id] })),
      master_volume: saved.master_volume,
    }));
  };

  const exportZip = async () => {
    if (!project) return;
    try {
      const exportPath = await invoke<string | null>('pick_save_destination', {
        defaultName: `${project.title.replace(/\s+/g, '_')}_stems.zip`,
        extension: 'zip',
      });
      if (!exportPath) return;
      showExportNotice(null);
      setError(null);
      setIsExporting(true);
      await invoke('export_stem_project_zip', { projectId: project.id, exportPath });
      showExportNotice(fmt(loc.stems.exportedZipTo, exportPath), 5000);
    } catch (err: unknown) {
      setError(fmt(loc.stems.errExportZip, errorMessage(err)));
    } finally {
      setIsExporting(false);
    }
  };

  return {
    project,
    mix,
    mixes,
    activeMixName,
    error,
    exportNotice,
    isExporting,
    isOriginalMode,
    switchToStems,
    switchToOriginal,
    changeMix,
    changeChannels,
    changeChannel,
    resetToUnity,
    saveMix,
    loadMix,
    exportZip,
  };
}

export type StemProjectStudio = ReturnType<typeof useStemProjectStudio>;
