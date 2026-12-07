import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import {
  Play,
  Pause,
} from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type {
  StemProject,
  StemChannel,
  StemProjectMix,
  ChannelMixSetting,
  StemProjectProgressPayload,
} from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { useLivePositionMs } from '../../state/livePlayback';
import { StemStudioWorkspace } from './stem-studio/StemStudioWorkspace';
import { StemStudioHeader } from './stem-studio/StemStudioHeader';
import { fmt } from '../../utils/fmt';
import { formatTime } from '../../utils/timeFormat';
import { Button, Callout, Card, IconButton, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

export interface StemProjectStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: number | null;
  currentTimeMs?: number;
  durationMs?: number;
  isPlaying?: boolean;
  onPlayPause?: () => void;
  onSeek?: (positionMs: number) => void;
  onSetLoop?: (startMs: number, endMs: number) => void;
  onOpenPianoRoll?: () => void;
  onOpenChords?: () => void;
  currentLang?: Language;
}

export const StemProjectStudioModal: React.FC<StemProjectStudioModalProps> = (props) => {
  const {
    isOpen,
    onClose,
    projectId,
    currentTimeMs: currentTimeMsProp = 0,
    durationMs = 180000,
    isPlaying = false,
    onPlayPause,
    onSeek,
    currentLang = 'en',
  } = props;
  // Live position/spectrum (livePlayback): this component renders, not the whole app.
  const currentTimeMs = useLivePositionMs(currentTimeMsProp);
  const t = getTranslations(currentLang);
  const loc = t;
  const [project, setProject] = useState<StemProject | null>(null);
  const [channels, setChannels] = useState<StemChannel[]>([]);
  const [masterVolume, setMasterVolume] = useState<number>(1.0);
  const [mixes, setMixes] = useState<StemProjectMix[]>([]);
  const [activeMixName, setActiveMixName] = useState<string>('Default (0 dB)');
  const [_loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredChannelId, setHoveredChannelId] = useState<string | null>(null);
  const saveMixTitleId = useId();
  const [newMixName, setNewMixName] = useState<string>('');
  const [isSavingMix, setIsSavingMix] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isOriginalMode, setIsOriginalMode] = useState<boolean>(false);
  const autoLoadedProjectIdRef = useRef<number | null>(null);
  const channelsRef = useRef<StemChannel[]>(channels);
  const isMountedRef = useRef(true);
  const fetchSeqRef = useRef(0);
  const exportNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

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
    setLoading(true);
    setError(null);
    try {
      const p = await invoke<StemProject | null>('get_stem_project', { projectId: targetProjectId });
      if (!isMountedRef.current || fetchSeqRef.current !== reqId) return;
      if (p) {
        channelsRef.current = p.channels;
        setProject(p);
        setChannels(p.channels);
        const m = await invoke<StemProjectMix[]>('get_stem_project_mixes', { projectId: targetProjectId });
        if (!isMountedRef.current || fetchSeqRef.current !== reqId) return;
        setMixes(m);
        if (p.active_mix_name) {
          setActiveMixName(p.active_mix_name);
        }
      }
    } catch (err: unknown) {
      if (!isMountedRef.current || fetchSeqRef.current !== reqId) return;
      setError(errorMessage(err));
    } finally {
      if (isMountedRef.current && fetchSeqRef.current === reqId) {
        setLoading(false);
      }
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
        fetchProjectData();
      } else {
        setProject((prev) => (prev ? { ...prev, progress: payload.progress } : null));
      }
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

  // Switch to the stem mix in real time
  const handleSwitchToStems = useCallback(
    async (startPlaying?: boolean) => {
      if (!projectId) return;
      try {
        await invoke('load_stem_project', {
          projectId,
          masterVolume,
          seekPositionMs: currentTimeMs,
          startPlaying: startPlaying ?? isPlaying,
        });
        setIsOriginalMode(false);
      } catch (err: unknown) {
        setError(fmt(loc.stems.errLoadStems, errorMessage(err)));
      }
    },
    [projectId, masterVolume, currentTimeMs, isPlaying, loc]
  );

  // Switch to the original track in real time (A/B)
  const handleSwitchToOriginal = useCallback(async () => {
    try {
      await invoke('restore_original_track');
      setIsOriginalMode(true);
    } catch (err: unknown) {
      setError(fmt(loc.stems.errRestoreTrack, errorMessage(err)));
    }
  }, [loc]);

  // Return to the original track and close the studio window
  const handleReturnToOriginalAndClose = async () => {
    try {
      await invoke('restore_original_track');
    } catch (err: unknown) {
      console.warn('Failed to restore the original track:', errorMessage(err));
    }
    onClose();
  };

  // Close the studio window (with a safe return to the original)
  const handleClose = async () => {
    if (!isOriginalMode) {
      try {
        await invoke('restore_original_track');
      } catch (err: unknown) {
        console.warn('Failed to restore the original track on close:', errorMessage(err));
      }
    }
    onClose();
  };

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
      void handleSwitchToStems(isPlaying);
    }
  }, [isOpen, projectId, project?.id, project?.status, handleSwitchToStems, isPlaying]);

  const updateChannelsAndSync = useCallback(
    (nextMasterVolume: number, transform: (prev: StemChannel[]) => StemChannel[]) => {
      const updated = transform(channelsRef.current);
      channelsRef.current = updated;
      setChannels(updated);
      void applyMixToEngine(updated, nextMasterVolume);
    },
    [applyMixToEngine],
  );

  // Change a single channel's volume slider
  const handleVolumeChange = (channelId: string, newVolume: number) => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, volume: newVolume } : ch)),
    );
  };

  // Change the pan
  const handlePanChange = (channelId: string, newPan: number) => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, pan: newPan } : ch)),
    );
  };

  // Toggle Solo
  const handleToggleSolo = (channelId: string) => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, solo: !ch.solo } : ch)),
    );
  };

  // Toggle Mute
  const handleToggleMute = (channelId: string) => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, mute: !ch.mute } : ch)),
    );
  };

  // Reset do 75% (0 dB unity gain)
  const handleResetAllToUnity = () => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => ({
        ...ch,
        volume: 0.75,
        pan: 0.0,
        mute: false,
        solo: false,
      })),
    );
  };

  // Quick presets
  const handleApplyPreset = (presetType: string) => {
    updateChannelsAndSync(masterVolume, (prev) =>
      prev.map((ch) => {
        let mute = false;
        let solo = false;
        const volume = 0.75;

        switch (presetType) {
          case 'karaoke':
            if (ch.id === 'lead_vocal' || ch.id === 'vocals') mute = true;
            break;
          case 'acapella':
            if (ch.id === 'lead_vocal' || ch.id === 'backing_vocals' || ch.id === 'vocals')
              solo = true;
            break;
          case 'drums_only':
            if (ch.parent_stem === 'drums' || ch.id === 'drums') solo = true;
            break;
          case 'rhythm_section':
            if (
              ch.parent_stem === 'drums' ||
              ch.id === 'drums' ||
              ch.id === 'bass'
            )
              solo = true;
            break;
          case 'instrumental':
            if (
              ch.id === 'lead_vocal' ||
              ch.id === 'backing_vocals' ||
              ch.id === 'vocals'
            )
              mute = true;
            break;
          case 'practice_guitar':
            if (
              ch.parent_stem === 'guitars' ||
              ch.id === 'guitar' ||
              ch.id === 'lead_guitar' ||
              ch.id === 'rhythm_guitar' ||
              ch.id === 'acoustic_guitar'
            )
              mute = true;
            break;
          default:
            break;
        }

        return { ...ch, volume, mute, solo };
      }),
    );
  };

  // Save the mix as a preset
  const handleSaveMix = async () => {
    if (!projectId || !newMixName.trim()) return;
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
        name: newMixName.trim(),
        is_default: false,
        channels: channelSettings,
        master_volume: masterVolume,
        updated_at: new Date().toISOString(),
      };

      await invoke('save_stem_project_mix', { mix: mixPayload });
      setActiveMixName(newMixName.trim());
      setIsSavingMix(false);
      setNewMixName('');
      await fetchProjectData();
    } catch (err: unknown) {
      setError(fmt(loc.stems.errSaveMix, errorMessage(err)));
    }
  };

  // Load a saved mix
  const handleLoadMix = (mix: StemProjectMix) => {
    const nextMasterVol = mix.master_volume || 1.0;
    setActiveMixName(mix.name);
    setMasterVolume(nextMasterVol);
    updateChannelsAndSync(nextMasterVol, (prev) =>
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
  const handleExportZip = async () => {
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

  const handlersRef = useRef({ handleToggleMute, handleToggleSolo, handleVolumeChange });
  useEffect(() => {
    handlersRef.current = { handleToggleMute, handleToggleSolo, handleVolumeChange };
  });

  // Keyboard shortcuts (Mute, Solo, 0 to reset)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === 'KeyM' && hoveredChannelId) {
        e.preventDefault();
        handlersRef.current.handleToggleMute(hoveredChannelId);
      } else if (e.code === 'KeyS' && hoveredChannelId) {
        e.preventDefault();
        handlersRef.current.handleToggleSolo(hoveredChannelId);
      } else if (e.code === 'Digit0' && hoveredChannelId) {
        e.preventDefault();
        handlersRef.current.handleVolumeChange(hoveredChannelId, 0.75);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, hoveredChannelId]);

  if (!isOpen) return null;

  const anySoloActive = channels.some((c) => c.solo);

  return (
    <>
      <ModalShell
        onClose={handleClose}
        layer="studio"
        size="full"
        closeOnBackdrop={false}
        label={project ? project.title : loc.stems.loadingProject}
        className="p-4"
      >
        {/* 1. TOP TOOLBAR (STUDIO HEADER) */}
        <StemStudioHeader {...props} project={project} loc={loc} channels={channels} handleSwitchToOriginal={handleSwitchToOriginal} t={t} isOriginalMode={isOriginalMode} handleSwitchToStems={handleSwitchToStems} handleReturnToOriginalAndClose={handleReturnToOriginalAndClose} activeMixName={activeMixName} mixes={mixes} handleLoadMix={handleLoadMix} handleResetAllToUnity={handleResetAllToUnity} setIsSavingMix={setIsSavingMix} handleExportZip={handleExportZip} handleClose={handleClose} />

        {exportNotice && (
          <Callout tone="green" className="mb-2.5 py-2 text-sm text-accent-green">
            {exportNotice}
          </Callout>
        )}

        {error && (
          <Callout tone="danger" className="mb-2.5 py-2 text-sm text-accent-red">
            {error}
          </Callout>
        )}

        {/* 2. MAIN WORKSPACE: STEM CHANNELS + MASTER PANEL */}
        <StemStudioWorkspace {...props} channels={channels} anySoloActive={anySoloActive} setHoveredChannelId={setHoveredChannelId} handleToggleSolo={handleToggleSolo} t={t} handleToggleMute={handleToggleMute} handlePanChange={handlePanChange} handleVolumeChange={handleVolumeChange} masterVolume={masterVolume} setMasterVolume={setMasterVolume} applyMixToEngine={applyMixToEngine} handleResetAllToUnity={handleResetAllToUnity} handleApplyPreset={handleApplyPreset} />

        {/* 3. BOTTOM PLAYBACK CONTROL CONSOLE (TRANSPORT BAR) */}
        <Card padding="none" className="mt-3 flex items-center justify-between rounded-2xl px-5 py-3">
          <div className="flex items-center gap-3.5">
            <IconButton
              size="lg"
              variant="primary"
              label={isPlaying ? loc.player.pause : loc.player.play}
              onClick={async () => {
                if (isOriginalMode) {
                  onPlayPause?.();
                } else {
                  if (!isPlaying) {
                    await handleSwitchToStems(true);
                    if (!isPlaying) onPlayPause?.();
                  } else {
                    onPlayPause?.();
                  }
                }
              }}
            >
              {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
            </IconButton>

            <span className="font-mono text-sm font-bold text-fg">
              {Math.floor(currentTimeMs / 60000)}:
              {Math.floor((currentTimeMs % 60000) / 1000)
                .toString()
                .padStart(2, '0')}
              {' / '}
              {Math.floor(durationMs / 60000)}:
              {Math.floor((durationMs % 60000) / 1000)
                .toString()
                .padStart(2, '0')}
            </span>
          </div>

          {/* Progress bar */}
          <div className="min-w-40 flex-1 sm:mx-4">
            <input
              type="range"
              min="0"
              max={durationMs || 100}
              value={currentTimeMs}
              onChange={(e) => onSeek?.(parseFloat(e.target.value))}
              aria-label={t.stems.seekLabel}
              aria-valuetext={`${formatTime(currentTimeMs)} / ${formatTime(durationMs)}`}
              className="w-full accent-accent-pink"
            />
          </div>

          <div className="flex items-center gap-3 text-xs text-fg-secondary">
            <span>{t.stems.shortcutsHint}</span>
          </div>
        </Card>
      </ModalShell>

      {/* Save mix dialog: a sibling of the studio shell, one layer above it, so Escape closes it first. */}
      {isSavingMix && (
        <ModalShell onClose={() => setIsSavingMix(false)} layer="tool" size="sm" labelledBy={saveMixTitleId}>
          <ModalHeader title={t.stems.saveMixTitle} titleId={saveMixTitleId} />
          <ModalBody>
            <TextField
              autoFocus
              aria-labelledby={saveMixTitleId}
              placeholder={t.stems.mixNamePlaceholder}
              value={newMixName}
              onChange={(e) => setNewMixName(e.target.value)}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" onClick={() => setIsSavingMix(false)}>
              {t.common.cancel}
            </Button>
            <Button variant="primary" onClick={handleSaveMix} disabled={!newMixName.trim()}>
              {t.common.save}
            </Button>
          </ModalFooter>
        </ModalShell>
      )}
    </>
  );
};
