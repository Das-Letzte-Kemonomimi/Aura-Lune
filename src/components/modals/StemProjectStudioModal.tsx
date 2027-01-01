import { useState, useEffect, useId, useRef } from 'react';
import { getTranslations, type Language } from '../../i18n';
import { StemStudioWorkspace } from './stem-studio/StemStudioWorkspace';
import { StemStudioTransport } from './stem-studio/StemStudioTransport';
import { StemStudioHeader } from './stem-studio/StemStudioHeader';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';
import { useStemProjectStudio } from './stem-studio/useStemProjectStudio';
import { Callout, DoneCheck, LoadingBlock, ModalShell } from '../ui';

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
  const titleId = useId();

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
    <ModalShell onClose={() => void handleClose()} layer="studio" size="full" closeOnBackdrop={false} labelledBy={titleId}>
      <StemStudioHeader titleId={titleId} studio={studio} isPlaying={isPlaying} onClose={() => void handleClose()} t={t} />

      <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        <StemLimitNotice
          trackId={project?.track_id}
          projectId={project?.id}
          separated={project?.status === 'ready'}
          t={t}
        />
        {studio.exportNotice && (
          <Callout tone="green" role="status" icon={<DoneCheck done />}>
            {studio.exportNotice}
          </Callout>
        )}
        {studio.error && <Callout tone="danger">{studio.error}</Callout>}

        {project ? (
          <StemStudioWorkspace studio={studio} onHoverChannel={setHoveredChannelId} t={t} />
        ) : (
          <div className="flex-1">{!studio.error && <LoadingBlock label={t.stems.loadingProject} />}</div>
        )}

        <StemStudioTransport
          currentTimeMs={currentTimeMs}
          durationMs={durationMs}
          isPlaying={isPlaying}
          onPlayPause={() => void handlePlayPause()}
          onSeek={onSeek}
          t={t}
        />
      </div>
    </ModalShell>
  );
}
