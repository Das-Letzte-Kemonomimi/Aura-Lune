import React, { useEffect, useId, useState } from 'react';
import { Activity, Music, Piano, Layers, Cpu, BarChart2, Sliders } from '../ui/icons';
import { invoke } from '../../api/ipc';
import { AudioReportView } from '../player/audio-report/AudioReportView';
import type { AnalysisTab } from '../../hooks/useModalManager';
import { type Language, getTranslations } from '../../i18n';
import { ModalBody, ModalHeader, ModalShell, SegmentedControl, Spinner, type SegmentedItem } from '../ui';

// Only the report is on screen when the dialog opens; the other tabs load with the first look at them.
const ChordTimelineView = React.lazy(() => import('../player/ChordTimelineView').then((m) => ({ default: m.ChordTimelineView })));
const PianoRollView = React.lazy(() => import('../player/piano-roll/PianoRollView').then((m) => ({ default: m.PianoRollView })));
const StemMixerPanel = React.lazy(() => import('./StemMixerPanel').then((m) => ({ default: m.StemMixerPanel })));
const ModelManagerPanel = React.lazy(() => import('./ModelManagerPanel').then((m) => ({ default: m.ModelManagerPanel })));
const StemProjectsLibraryView = React.lazy(() =>
  import('../../views/stems/StemProjectsLibraryView').then((m) => ({ default: m.StemProjectsLibraryView })),
);

export interface MusicAnalysisModalProps {
  onClose: () => void;
  trackId?: number;
  trackPath?: string;
  trackTitle?: string;
  trackArtist?: string;
  /** Fallback position (until the first live status); the cards read the live position themselves. */
  currentTimeMs: number;
  durationMs: number;
  isPlaying: boolean;
  /** Speed of the source time relative to real time (see `playbackSpeed`). */
  playbackSpeed: number;
  onNotify: (message: string, isError?: boolean) => void;
  pitchSemitones: number;
  onSeek: (positionMs: number) => void;
  onSetLoop: (startMs: number, endMs: number) => void;
  initialTab: AnalysisTab;
  onOpenStemProject: (projectId: number) => void;
  onOpenCreateProject: () => void;
  currentLang: Language;
}

export function MusicAnalysisModal({
  onClose,
  trackId,
  trackPath,
  trackTitle,
  trackArtist,
  currentTimeMs,
  durationMs,
  isPlaying,
  playbackSpeed,
  onNotify,
  pitchSemitones,
  onSeek,
  onSetLoop,
  initialTab,
  onOpenStemProject,
  onOpenCreateProject,
  currentLang,
}: MusicAnalysisModalProps) {
  const t = getTranslations(currentLang);
  const titleId = useId();
  const displayTitle = trackTitle || t.player.track;
  const displayArtist = trackArtist || t.player.artist;
  // A new track starts these views afresh, so a late result of the last one cannot land in them.
  const trackKey = trackId ?? trackPath;
  const [activeTab, setActiveTab] = useState(initialTab);

  // Closing the window ends the report's decode; another tab keeps it going.
  useEffect(() => {
    if (!trackPath) return;
    return () => {
      void invoke('cancel_audio_report', { path: trackPath }).catch(() => {
        // The measuring then runs to its end, as it would without the request.
      });
    };
  }, [trackPath]);

  const tabs: SegmentedItem<AnalysisTab>[] = [
    { value: 'audio', label: t.audioReport.tab, icon: <Activity size={14} /> },
    { value: 'chords', label: t.analysis.tabChords, icon: <Music size={14} /> },
    { value: 'pianoroll', label: t.analysis.tabPianoRoll, icon: <Piano size={14} /> },
    { value: 'stems', label: t.analysis.tabStems, icon: <Layers size={14} /> },
    { value: 'projects', label: t.analysis.tabProjects, icon: <Sliders size={14} /> },
    { value: 'models', label: t.analysis.tabModels, icon: <Cpu size={14} /> },
  ];

  return (
    <ModalShell onClose={onClose} layer="studio" size="full" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.analysis.title}
        subtitle={<span className="block truncate">{displayTitle} • {displayArtist}</span>}
        icon={<BarChart2 size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
        actions={
          <SegmentedControl label={t.analysis.title} items={tabs} value={activeTab} onChange={setActiveTab} />
        }
      />

      <ModalBody className="p-5">
        {activeTab === 'audio' && (
          <AudioReportView trackPath={trackPath} trackTitle={displayTitle} currentLang={currentLang} />
        )}

        <React.Suspense fallback={<div className="flex h-full items-center justify-center"><Spinner /></div>}>
          {activeTab === 'chords' && (
            <ChordTimelineView
              key={trackKey}
              trackId={trackId}
              trackPath={trackPath}
              trackTitle={displayTitle}
              trackArtist={displayArtist}
              currentTimeMs={currentTimeMs}
              durationMs={durationMs}
              pitchSemitones={pitchSemitones}
              playbackSpeed={playbackSpeed}
              onSeek={onSeek}
              onSetLoop={onSetLoop}
              currentLang={currentLang}
            />
          )}

          {activeTab === 'pianoroll' && (
            <PianoRollView
              trackId={trackId}
              trackPath={trackPath}
              trackTitle={displayTitle}
              currentTimeMs={currentTimeMs}
              durationMs={durationMs}
              isPlaying={isPlaying}
              speed={playbackSpeed}
              onSeek={onSeek}
              onNotify={onNotify}
              currentLang={currentLang}
            />
          )}

          {activeTab === 'stems' && (
            <StemMixerPanel key={trackKey} trackId={trackId} trackPath={trackPath} currentLang={currentLang} />
          )}

          {activeTab === 'projects' && (
            <div className="h-full overflow-y-auto">
              <StemProjectsLibraryView
                currentLang={currentLang}
                onOpenProject={onOpenStemProject}
                onOpenCreateProject={onOpenCreateProject}
              />
            </div>
          )}

          {activeTab === 'models' && <ModelManagerPanel currentLang={currentLang} />}
        </React.Suspense>
      </ModalBody>
    </ModalShell>
  );
}
