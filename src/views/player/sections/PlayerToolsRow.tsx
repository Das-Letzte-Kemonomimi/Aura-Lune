import React, { useCallback, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  Bookmark,
  ChevronDown,
  Disc3,
  FileAudio,
  Layers,
  Metronome,
  Radio,
  RotateCcw,
  Scissors,
  Trash2,
  X,
} from '../../../components/ui/icons';
import type { DspEngineType, PlaybackStatus } from '../../../types/player';
import { DSP_ENGINE_NAMES } from '../../../utils/dspEngines';
import type { PlayerViewProps } from '../PlayerView';
import { MenuItem, Popover, SegmentedControl } from '../../../components/ui';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import { currentPositionMs } from '../../../state/livePlayback';
import { fmt } from '../../../utils/fmt';
import { KitButton, KitGroup } from './kit';

export type PlayerToolsRowProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'activeTrackId'
  | 'currentBookmark'
  | 'currentTrackBookmarks'
  | 'formatTime'
  | 'formatTimeMs'
  | 'handleDeleteBookmark'
  | 'handleEngineChange'
  | 'handleOpenCreateStemProject'
  | 'handleRestoreOriginalTrack'
  | 'handleSaveBookmark'
  | 'loopPointA'
  | 'loopPointB'
  | 'practiceSession'
  | 'setIsAnalysisModalOpen'
  | 'setIsAudioPathModalOpen'
  | 'setIsBookmarksModalOpen'
  | 'setIsExportOpen'
  | 'setIsHarmonicSuggesterOpen'
  | 'setIsKeyBpmModalOpen'
  | 'setIsLoopEditorOpen'
  | 'setIsPracticeModeOpen'
  | 'setLoopPointA'
  | 'setLoopPointB'
  | 'showMessage'
> & {
  status: PlaybackStatus;
};

/** What the row gives up to stay on one line: the names next to icons, then the single line itself. */
const TRIM_STEPS = ['', 'names', 'names wrap'] as const;

/** Name next to an icon. Stays readable by assistive tech when the row only has room for icons. */
function Name({ children }: { children: React.ReactNode }) {
  return <span className="group-data-[trim~=names]/tools:sr-only">{children}</span>;
}

function practiceText(loc: PlayerViewProps['loc'], session: PlayerViewProps['practiceSession']): string {
  if (session.phase === 'preparing') return loc.practice.analyzing;
  if (session.phase === 'countIn') return loc.practice.countingIn;
  return fmt(loc.practice.progress, String(session.pass), String(session.tempoPercent));
}

/** Second tool row: what can be done with the song. Loop, bookmarks, practice, stems, analysis, export, audio path, engine. */
export const PlayerToolsRow: React.FC<PlayerToolsRowProps> = React.memo(({
  activeTrackId,
  currentBookmark,
  currentTrackBookmarks,
  formatTime,
  formatTimeMs,
  handleDeleteBookmark,
  handleEngineChange,
  handleOpenCreateStemProject,
  handleRestoreOriginalTrack,
  handleSaveBookmark,
  loc,
  loopPointA,
  loopPointB,
  practiceSession,
  setIsAnalysisModalOpen,
  setIsAudioPathModalOpen,
  setIsBookmarksModalOpen,
  setIsExportOpen,
  setIsHarmonicSuggesterOpen,
  setIsKeyBpmModalOpen,
  setIsLoopEditorOpen,
  setIsPracticeModeOpen,
  setLoopPointA,
  setLoopPointB,
  showMessage,
  status,
}) => {
  const rowRef = useRef<HTMLDivElement>(null);
  useTrimToFit(rowRef, rowRef, TRIM_STEPS);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const closeAnalysis = useCallback(() => setAnalysisOpen(false), []);

  const practising = practiceSession.phase !== 'idle';
  const pointCount = currentTrackBookmarks.length;
  const openPoints = () => {
    if (!activeTrackId && !status.current_track?.track_id) {
      showMessage(loc.player.loadTrackToManageBookmarks, true);
      return;
    }
    setIsBookmarksModalOpen(true);
  };
  /** Closes the Analysis menu, then opens the dialog. */
  const openFromMenu = (setOpen: (open: boolean) => void) => () => {
    closeAnalysis();
    setOpen(true);
  };

  return (
    <div ref={rowRef} className="group/tools flex min-w-0 items-center gap-2 border-t border-black/35 px-3 py-1 data-[trim~=wrap]:flex-wrap">
      <KitGroup label={loc.player.loopAB}>
        <KitButton
          pressed={loopPointA !== null}
          onClick={() => {
            const pos = currentPositionMs(status.position_ms);
            setLoopPointA(pos);
            showMessage(fmt(loc.player.pointAUpdatedMsg, formatTimeMs(pos)));
          }}
          title={loopPointA !== null ? `A ${formatTimeMs(loopPointA)}\n${loc.player.setPointAAtCurrent}` : loc.player.setPointAAtCurrent}
          className="font-bold"
        >
          A
        </KitButton>
        <KitButton
          pressed={loopPointB !== null}
          onClick={() => {
            const pos = currentPositionMs(status.position_ms);
            setLoopPointB(pos);
            showMessage(fmt(loc.player.pointBUpdatedMsg, formatTimeMs(pos)));
          }}
          title={loopPointB !== null ? `B ${formatTimeMs(loopPointB)}\n${loc.player.setPointBAtCurrent}` : loc.player.setPointBAtCurrent}
          className="font-bold"
        >
          B
        </KitButton>
        <KitButton icon={<Scissors />} title={loc.player.editLoopTooltip} onClick={() => setIsLoopEditorOpen(true)}>
          <Name>{loc.practice.editLoop}</Name>
        </KitButton>
        {(loopPointA !== null || loopPointB !== null) && (
          <KitButton
            icon={<X />}
            aria-label={loc.player.clearLoop}
            title={loc.shortcuts.loopClear}
            onClick={() => {
              setLoopPointA(null);
              setLoopPointB(null);
              showMessage(loc.player.clearedLoopMsg);
            }}
          />
        )}
      </KitGroup>

      <KitGroup label={loc.player.pointsLabel}>
        <KitButton
          icon={<Bookmark fill={currentBookmark !== null ? 'currentColor' : 'none'} />}
          title={loc.player.bookmarkDesc}
          onClick={() => void handleSaveBookmark()}
          onContextMenu={(e) => {
            e.preventDefault();
            openPoints();
          }}
          className={currentBookmark !== null ? 'text-lit-amber hover:text-lit-amber' : undefined}
        >
          <Name>{loc.player.bookmark}</Name>
        </KitButton>
        {currentBookmark !== null && (
          <KitButton
            icon={<Trash2 />}
            aria-label={loc.player.bookmarkDelete}
            title={`${loc.player.bookmarkDelete} (${formatTime(currentBookmark)})`}
            onClick={(e) => void handleDeleteBookmark(e)}
          />
        )}
        <KitButton
          aria-label={pointCount > 0 ? fmt(loc.player.bookmarksModalTitle, String(pointCount)) : loc.player.bookmarkOptions}
          title={pointCount > 0 ? fmt(loc.player.bookmarksModalTitle, String(pointCount)) : loc.player.bookmarkOptions}
          aria-haspopup="dialog"
          onClick={openPoints}
          className="gap-0.5 px-1"
        >
          {pointCount > 0 && <span className="font-mono font-bold text-lit-amber">{pointCount}</span>}
          <ChevronDown className="size-3" />
        </KitButton>
      </KitGroup>

      <KitGroup label={loc.practice.title}>
        <KitButton icon={<Metronome />} pressed={practising} title={loc.practice.title} onClick={() => setIsPracticeModeOpen(true)}>
          {/* A running session keeps its progress on show even when the other names are gone. */}
          {practising ? practiceText(loc, practiceSession) : <Name>{loc.player.practice}</Name>}
        </KitButton>
        {status.is_stems_active ? (
          <KitButton icon={<RotateCcw />} pressed title={loc.player.returnToOriginalTooltip} onClick={handleRestoreOriginalTrack}>
            {loc.player.stemMix}: {loc.player.restoreOriginal}
          </KitButton>
        ) : (
          <KitButton icon={<Layers />} title={loc.nav.stemProjectsTitle} onClick={handleOpenCreateStemProject}>
            <Name>{loc.player.stems}</Name>
          </KitButton>
        )}
      </KitGroup>

      <KitGroup label={loc.nav.analysisBtn}>
        <Popover
          open={analysisOpen}
          onClose={closeAnalysis}
          fixed
          label={loc.nav.analysisBtn}
          className="min-w-52"
          trigger={
            <KitButton
              icon={<BarChart2 />}
              title={loc.nav.analysisTitle}
              aria-haspopup="menu"
              aria-expanded={analysisOpen}
              onClick={() => setAnalysisOpen((v) => !v)}
            >
              <Name>{loc.nav.analysisBtn}</Name>
              <ChevronDown className="size-3" />
            </KitButton>
          }
        >
          <MenuItem icon={<Activity size={15} />} title={loc.nav.keyBpmTitle} onClick={openFromMenu(setIsKeyBpmModalOpen)}>
            {loc.nav.keyBpmBtn}
          </MenuItem>
          <MenuItem icon={<BarChart2 size={15} />} title={loc.nav.analysisTitle} onClick={openFromMenu(setIsAnalysisModalOpen)}>
            {loc.nav.analysisBtn}
          </MenuItem>
          <MenuItem icon={<Disc3 size={15} />} title={`${loc.nav.harmonicSuggester} (Camelot & BPM)`} onClick={openFromMenu(setIsHarmonicSuggesterOpen)}>
            {loc.nav.harmonicDj}
          </MenuItem>
        </Popover>
        <KitButton icon={<FileAudio />} title={loc.settings.exportOpus} onClick={() => setIsExportOpen(true)}>
          <Name>{loc.nav.export}</Name>
        </KitButton>
      </KitGroup>

      <div className="ml-auto flex shrink-0 items-center gap-2 group-data-[trim~=wrap]/tools:ml-0">
        <KitButton
          icon={<Radio />}
          title={loc.commandPalette.actionAudioPathSubtitle}
          aria-haspopup="dialog"
          onClick={() => setIsAudioPathModalOpen(true)}
        >
          <Name>{loc.player.audioPath}</Name>
        </KitButton>
        <SegmentedControl<DspEngineType>
          label={loc.dsp.engine}
          size="sm"
          tone="cyan"
          value={status.engine}
          onChange={handleEngineChange}
          className="shrink-0 flex-nowrap gap-0.5 rounded-lg p-0.5"
          items={[
            { value: 'Bypass', label: 'Bypass', title: loc.dsp.bypassDesc, tone: 'green' },
            { value: 'RubberBand', label: 'RB R2', title: `${DSP_ENGINE_NAMES.RubberBand}: ${loc.dsp.rubberbandDesc}` },
            { value: 'RubberBandR3', label: 'RB R3', title: `${DSP_ENGINE_NAMES.RubberBandR3}: ${loc.dsp.rubberbandR3Desc}` },
            { value: 'SoundTouch', label: 'SoundTouch', title: loc.dsp.soundtouchDesc },
          ]}
        />
      </div>
    </div>
  );
});

PlayerToolsRow.displayName = 'PlayerToolsRow';
