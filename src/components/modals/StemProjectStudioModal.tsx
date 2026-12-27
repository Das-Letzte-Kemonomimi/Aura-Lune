import React, { useState, useEffect, useId, useRef } from 'react';
import { getTranslations, type Language } from '../../i18n';
import { StemStudioWorkspace } from './stem-studio/StemStudioWorkspace';
import { applyStemPreset } from './stem-studio/stemPresets';
import { StemStudioTransport } from './stem-studio/StemStudioTransport';
import { StemStudioHeader } from './stem-studio/StemStudioHeader';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';
import { useStemProjectStudio } from './stem-studio/useStemProjectStudio';
import { Button, Callout, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

export interface StemProjectStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: number | null;
  currentTimeMs?: number;
  /** The library track and the stem project that are playing: whose position `currentTimeMs` is. */
  playingTrackId?: number | null;
  playingProjectId?: number | null;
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
    playingTrackId = null,
    playingProjectId = null,
    durationMs = 180000,
    isPlaying = false,
    onPlayPause,
    onSeek,
    currentLang = 'en',
  } = props;
  const t = getTranslations(currentLang);
  const loc = t;
  const {
    project,
    channels,
    mixes,
    activeMixName,
    masterVolume,
    error,
    exportNotice,
    isOriginalMode,
    switchToStems: handleSwitchToStems,
    switchToOriginal: handleSwitchToOriginal,
    restoreOriginal,
    updateChannels,
    applyMixToEngine,
    setMasterVolume,
    saveMix,
    loadMix: handleLoadMix,
    exportZip: handleExportZip,
  } = useStemProjectStudio({
    projectId,
    isOpen,
    isPlaying,
    currentTimeMs: currentTimeMsProp,
    playingTrackId,
    playingProjectId,
    loc,
  });
  const [hoveredChannelId, setHoveredChannelId] = useState<string | null>(null);
  const saveMixTitleId = useId();
  const [newMixName, setNewMixName] = useState<string>('');
  const [isSavingMix, setIsSavingMix] = useState<boolean>(false);

  const handleTransportPlayPause = async () => {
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
  };

  // Return to the original track and close the studio window
  const handleReturnToOriginalAndClose = async () => {
    await restoreOriginal();
    onClose();
  };

  // Close the studio window (with a safe return to the original)
  const handleClose = async () => {
    if (!isOriginalMode) await restoreOriginal();
    onClose();
  };

  // Change a single channel's volume slider
  const handleVolumeChange = (channelId: string, newVolume: number) => {
    updateChannels(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, volume: newVolume } : ch)),
    );
  };

  // Change the pan
  const handlePanChange = (channelId: string, newPan: number) => {
    updateChannels(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, pan: newPan } : ch)),
    );
  };

  // Toggle Solo
  const handleToggleSolo = (channelId: string) => {
    updateChannels(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, solo: !ch.solo } : ch)),
    );
  };

  // Toggle Mute
  const handleToggleMute = (channelId: string) => {
    updateChannels(masterVolume, (prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, mute: !ch.mute } : ch)),
    );
  };

  // Reset do 75% (0 dB unity gain)
  const handleResetAllToUnity = () => {
    updateChannels(masterVolume, (prev) =>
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
    updateChannels(masterVolume, (prev) =>
      prev.map((ch) => applyStemPreset(ch, presetType)),
    );
  };

  const handleSaveMix = async () => {
    if (!(await saveMix(newMixName))) return;
    setIsSavingMix(false);
    setNewMixName('');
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

        <StemLimitNotice
          trackId={project?.track_id}
          projectId={project?.id}
          separated={project?.status === 'ready'}
          className="mb-2.5 py-2 text-sm"
          t={t}
        />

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
        <StemStudioTransport
          currentTimeMs={currentTimeMsProp}
          durationMs={durationMs}
          isPlaying={isPlaying}
          onPlayPause={handleTransportPlayPause}
          onSeek={onSeek}
          t={t}
        />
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
            <Button onClick={() => setIsSavingMix(false)}>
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
