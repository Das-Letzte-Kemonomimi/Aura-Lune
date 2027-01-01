import { useState, useEffect, useId, useRef } from 'react';
import { getTranslations, type Language } from '../../i18n';
import { StemStudioWorkspace } from './stem-studio/StemStudioWorkspace';
import { StemStudioTransport } from './stem-studio/StemStudioTransport';
import { StemStudioHeader } from './stem-studio/StemStudioHeader';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';
import { useStemProjectStudio } from './stem-studio/useStemProjectStudio';
import { Button, Callout, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

interface StemProjectStudioModalProps {
  onClose: () => void;
  projectId: number;
  currentTimeMs: number;
  /** The library track and the stem project that are playing: whose position `currentTimeMs` is. */
  playingTrackId: number | null;
  playingProjectId: number | null;
  durationMs: number;
  isPlaying: boolean;
  onPlayPause: () => void;
  onSeek: (positionMs: number) => void;
  currentLang: Language;
}

export function StemProjectStudioModal({
  onClose,
  projectId,
  currentTimeMs,
  playingTrackId,
  playingProjectId,
  durationMs,
  isPlaying,
  onPlayPause,
  onSeek,
  currentLang,
}: StemProjectStudioModalProps) {
  const t = getTranslations(currentLang);
  const studio = useStemProjectStudio({
    projectId,
    isPlaying,
    currentTimeMs,
    playingTrackId,
    playingProjectId,
    loc: t,
  });
  const { project, isOriginalMode } = studio;
  const [hoveredChannelId, setHoveredChannelId] = useState<string | null>(null);
  const saveMixTitleId = useId();
  const [newMixName, setNewMixName] = useState('');
  const [isSavingMix, setIsSavingMix] = useState(false);

  const handlePlayPause = async () => {
    // Loading the stems also starts them; only without them is the player asked.
    const startsStems = !isOriginalMode && !isPlaying && (await studio.switchToStems(true));
    if (!startsStems) onPlayPause();
  };

  /** Puts the original track back before the studio closes. */
  const handleClose = async () => {
    if (!isOriginalMode) await studio.switchToOriginal();
    onClose();
  };

  const handleSaveMix = async () => {
    if (!(await studio.saveMix(newMixName))) return;
    setIsSavingMix(false);
    setNewMixName('');
  };

  const changeChannelRef = useRef(studio.changeChannel);
  useEffect(() => {
    changeChannelRef.current = studio.changeChannel;
  });

  // Keyboard shortcuts for the strip under the pointer: mute, solo, 0 dB
  useEffect(() => {
    if (!hoveredChannelId) return;
    const shortcuts: Record<string, Parameters<typeof studio.changeChannel>[1]> = {
      KeyM: ({ mute }) => ({ mute: !mute }),
      KeyS: ({ solo }) => ({ solo: !solo }),
      Digit0: () => ({ volume: 0.75 }),
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!Object.hasOwn(shortcuts, e.code)) return;
      e.preventDefault();
      changeChannelRef.current(hoveredChannelId, shortcuts[e.code]);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hoveredChannelId]);

  return (
    <>
      <ModalShell
        onClose={() => void handleClose()}
        layer="studio"
        size="full"
        closeOnBackdrop={false}
        label={project?.title ?? t.stems.loadingProject}
        className="p-4"
      >
        <StemStudioHeader
          studio={studio}
          isPlaying={isPlaying}
          onSaveMix={() => setIsSavingMix(true)}
          onClose={() => void handleClose()}
          t={t}
        />

        <StemLimitNotice
          trackId={project?.track_id}
          projectId={project?.id}
          separated={project?.status === 'ready'}
          className="mb-2.5 py-2 text-sm"
          t={t}
        />

        {studio.exportNotice && (
          <Callout tone="green" className="mb-2.5 py-2 text-sm text-accent-green">
            {studio.exportNotice}
          </Callout>
        )}

        {studio.error && (
          <Callout tone="danger" className="mb-2.5 py-2 text-sm text-accent-red">
            {studio.error}
          </Callout>
        )}

        <StemStudioWorkspace studio={studio} onHoverChannel={setHoveredChannelId} t={t} />

        <StemStudioTransport
          currentTimeMs={currentTimeMs}
          durationMs={durationMs}
          isPlaying={isPlaying}
          onPlayPause={() => void handlePlayPause()}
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
            <Button onClick={() => setIsSavingMix(false)}>{t.common.cancel}</Button>
            <Button variant="primary" onClick={handleSaveMix} disabled={!newMixName.trim()}>
              {t.common.save}
            </Button>
          </ModalFooter>
        </ModalShell>
      )}
    </>
  );
}
