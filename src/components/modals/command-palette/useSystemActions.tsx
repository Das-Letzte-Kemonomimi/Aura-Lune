import { useMemo } from 'react';
import {
  Music,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Shuffle,
  Sliders,
  Sparkles,
  Maximize2,
  Activity,
  Layers,
  Square,
  Download,
  ExternalLink,
  Waves,
  Disc3,
  Headphones,
  Wrench,
  Radio,
} from '../../ui/icons';
import { invoke } from '../../../api/ipc';
import { requestOpenSettings } from '../../../state/settingsNavigation';
import type { Translations } from '../../../i18n';
import type { CommandItem } from './commandItem';
import type { CommandPaletteModalProps } from '../CommandPaletteModal';

interface SystemActionsOptions
  extends Pick<
    CommandPaletteModalProps,
    | 'isPlaying'
    | 'stopAfterCurrent'
    | 'onTogglePlay'
    | 'onClose'
    | 'onNext'
    | 'onPrevious'
    | 'onToggleShuffle'
    | 'onShuffleAll'
    | 'onOpenAudioPath'
    | 'onOpenHealthCheck'
    | 'onToggleStopAfterCurrent'
    | 'onOpenBigScreen'
    | 'onOpenSoundscape'
    | 'onOpenHarmonicSuggester'
    | 'onOpenAutoEq'
    | 'onOpenParametricEq'
    | 'onOpenDynamicsStudio'
    | 'onSetAmbience'
    | 'onSetDspEngine'
    | 'onResetDsp'
    | 'onOpenReplayGainScanner'
    | 'onSelectTab'
  > {
  loc: Translations;
}

/** The fixed commands of the palette: playback, windows, sound and navigation. */
export function useSystemActions({
  isPlaying,
  stopAfterCurrent,
  onTogglePlay,
  onClose,
  onNext,
  onPrevious,
  onToggleShuffle,
  onShuffleAll,
  onOpenAudioPath,
  onOpenHealthCheck,
  onToggleStopAfterCurrent,
  onOpenBigScreen,
  onOpenSoundscape,
  onOpenHarmonicSuggester,
  onOpenAutoEq,
  onOpenParametricEq,
  onOpenDynamicsStudio,
  onSetAmbience,
  onSetDspEngine,
  onResetDsp,
  onOpenReplayGainScanner,
  onSelectTab,
  loc,
}: SystemActionsOptions): CommandItem[] {
  return useMemo(() => {
    return [
      {
        id: 'action-play-pause',
        type: 'action',
        title: isPlaying
          ? loc.commandPalette.actionPause
          : loc.commandPalette.actionPlay,
        subtitle: loc.commandPalette.actionPlayerControl,
        icon: isPlaying ? <Pause size={18} /> : <Play size={18} />,
        badge: 'Space',
        onExecute: () => {
          onTogglePlay();
          onClose();
        },
      },
      {
        id: 'action-next',
        type: 'action',
        title: loc.commandPalette.actionNext,
        subtitle: loc.commandPalette.actionNextSubtitle,
        icon: <SkipForward size={18} />,
        badge: 'N',
        onExecute: () => {
          onNext();
          onClose();
        },
      },
      {
        id: 'action-prev',
        type: 'action',
        title: loc.commandPalette.actionPrev,
        subtitle: loc.commandPalette.actionPrevSubtitle,
        icon: <SkipBack size={18} />,
        badge: 'P',
        onExecute: () => {
          onPrevious();
          onClose();
        },
      },
      {
        id: 'action-shuffle',
        type: 'action',
        title: loc.commandPalette.actionShuffle,
        subtitle: loc.commandPalette.actionShuffleSubtitle,
        icon: <Shuffle size={18} />,
        onExecute: () => {
          onToggleShuffle();
          onClose();
        },
      },
      {
        id: 'action-shuffle-all',
        type: 'action',
        title: loc.commandPalette.actionShuffleAll,
        subtitle: loc.commandPalette.actionShuffleAllSubtitle,
        icon: <Shuffle size={18} />,
        badge: '1.0',
        onExecute: () => {
          if (onShuffleAll) {
            onShuffleAll();
          }
          onClose();
        },
      },
      {
        id: 'action-audio-path',
        type: 'action',
        title: loc.audioPath.title,
        subtitle: loc.commandPalette.actionAudioPathSubtitle,
        icon: <Radio size={18} />,
        onExecute: () => {
          onOpenAudioPath();
          onClose();
        },
      },
      {
        id: 'action-health-check',
        type: 'action',
        title: loc.commandPalette.actionHealthCheck,
        subtitle: loc.commandPalette.actionHealthCheckSubtitle,
        icon: <Activity size={18} />,
        onExecute: () => {
          if (onOpenHealthCheck) {
            onOpenHealthCheck();
          }
          onClose();
        },
      },
      {
        id: 'action-stop-after-current',
        type: 'action',
        title: `${loc.commandPalette.actionStopAfterCurrent} ${stopAfterCurrent ? `• ${loc.commandPalette.activeTag}` : ''}`,
        subtitle: loc.commandPalette.actionStopAfterCurrentSubtitle,
        icon: <Square size={18} className={stopAfterCurrent ? 'fill-accent-pink' : undefined} />,
        badge: stopAfterCurrent ? 'ON' : 'OFF',
        onExecute: () => {
          if (onToggleStopAfterCurrent) {
            onToggleStopAfterCurrent();
          }
          onClose();
        },
      },
      {
        id: 'action-url-import',
        type: 'action',
        title: loc.commandPalette.actionUrlImport,
        subtitle: loc.commandPalette.actionUrlImportSubtitle,
        icon: <Download size={18} />,
        badge: 'yt-dlp',
        onExecute: () => {
          onSelectTab('downloads');
          onClose();
        },
      },
      {
        id: 'action-downloads-window',
        type: 'action',
        title: loc.downloads.openWindow,
        subtitle: loc.downloads.subtitle,
        icon: <ExternalLink size={18} />,
        badge: 'yt-dlp',
        onExecute: () => {
          void invoke('open_downloads_window');
          onClose();
        },
      },
      {
        id: 'action-external-tools',
        type: 'action',
        title: loc.commandPalette.actionExternalTools,
        subtitle: loc.commandPalette.actionExternalToolsSubtitle,
        icon: <Wrench size={18} />,
        onExecute: () => {
          requestOpenSettings('tools');
          onClose();
        },
      },
      {
        id: 'action-big-screen',
        type: 'action',
        title: loc.commandPalette.actionBigScreen,
        subtitle: loc.commandPalette.actionBigScreenSubtitle,
        icon: <Maximize2 size={18} />,
        badge: 'F11',
        onExecute: () => {
          onOpenBigScreen();
          onClose();
        },
      },
      {
        id: 'action-soundscape-mixer',
        type: 'action',
        title: loc.commandPalette.actionSoundscape,
        subtitle: loc.commandPalette.actionSoundscapeSubtitle,
        icon: <Waves size={18} />,
        badge: 'Ambience',
        onExecute: () => {
          if (onOpenSoundscape) {
            onOpenSoundscape();
          }
          onClose();
        },
      },
      {
        id: 'action-harmonic-suggester',
        type: 'action',
        title: loc.commandPalette.actionHarmonicSuggester,
        subtitle: loc.commandPalette.actionHarmonicSuggesterSubtitle,
        icon: <Disc3 size={18} />,
        badge: 'DJ / Camelot',
        onExecute: () => {
          if (onOpenHarmonicSuggester) {
            onOpenHarmonicSuggester();
          }
          onClose();
        },
      },
      {
        id: 'action-auto-eq-profiles',
        type: 'action',
        title: loc.commandPalette.actionAutoEq,
        subtitle: loc.commandPalette.actionAutoEqSubtitle,
        icon: <Headphones size={18} />,
        badge: 'AutoEQ',
        onExecute: () => {
          if (onOpenAutoEq) {
            onOpenAutoEq();
          }
          onClose();
        },
      },
      {
        id: 'action-parametric-eq',
        type: 'action',
        title: loc.commandPalette.actionParametricEq,
        subtitle: loc.commandPalette.actionParametricEqSubtitle,
        icon: <Sliders size={18} />,
        badge: 'PEQ Studio',
        onExecute: () => {
          if (onOpenParametricEq) {
            onOpenParametricEq();
          }
          onClose();
        },
      },
      {
        id: 'action-dynamics-studio',
        type: 'action',
        title: loc.commandPalette.actionDynamics,
        subtitle: loc.commandPalette.actionDynamicsSubtitle,
        icon: <Activity size={18} />,
        badge: 'Dynamics',
        onExecute: () => {
          if (onOpenDynamicsStudio) {
            onOpenDynamicsStudio();
          }
          onClose();
        },
      },
      // Ambience modes
      {
        id: 'action-ambience-sakura',
        type: 'action',
        title: loc.commandPalette.actionAmbienceSakura,
        subtitle: loc.commandPalette.actionAmbienceSakuraSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('sakura');
          onClose();
        },
      },
      {
        id: 'action-ambience-neon-rain',
        type: 'action',
        title: loc.commandPalette.actionAmbienceNeon,
        subtitle: loc.commandPalette.actionAmbienceNeonSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('neon_rain');
          onClose();
        },
      },
      {
        id: 'action-ambience-meteor',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMeteor,
        subtitle: loc.commandPalette.actionAmbienceMeteorSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('meteor_shower');
          onClose();
        },
      },
      {
        id: 'action-ambience-matrix',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMatrix,
        subtitle: loc.commandPalette.actionAmbienceMatrixSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('matrix_rain');
          onClose();
        },
      },
      {
        id: 'action-ambience-momiji',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMomiji,
        subtitle: loc.commandPalette.actionAmbienceMomijiSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('momiji');
          onClose();
        },
      },
      {
        id: 'action-ambience-fireflies',
        type: 'action',
        title: loc.commandPalette.actionAmbienceFireflies,
        subtitle: loc.commandPalette.actionAmbienceFirefliesSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('fireflies');
          onClose();
        },
      },
      {
        id: 'action-ambience-snow',
        type: 'action',
        title: loc.commandPalette.actionAmbienceSnow,
        subtitle: loc.commandPalette.actionAmbienceSnowSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('snow');
          onClose();
        },
      },
      {
        id: 'action-ambience-embers',
        type: 'action',
        title: loc.commandPalette.actionAmbienceEmbers,
        subtitle: loc.commandPalette.actionAmbienceEmbersSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('embers');
          onClose();
        },
      },
      {
        id: 'action-ambience-off',
        type: 'action',
        title: loc.commandPalette.actionAmbienceOff,
        subtitle: loc.commandPalette.actionAmbienceOffSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('off');
          onClose();
        },
      },
      // DSP Engines
      {
        id: 'action-dsp-rubberband',
        type: 'action',
        title: loc.commandPalette.actionDspRubberBand,
        subtitle: loc.commandPalette.actionDspRubberBandSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onSetDspEngine('RubberBand');
          onClose();
        },
      },
      {
        id: 'action-dsp-rubberband-r3',
        type: 'action',
        title: loc.commandPalette.actionDspRubberBandR3,
        subtitle: loc.commandPalette.actionDspRubberBandR3Subtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onSetDspEngine('RubberBandR3');
          onClose();
        },
      },
      {
        id: 'action-dsp-soundtouch',
        type: 'action',
        title: loc.commandPalette.actionDspSoundTouch,
        subtitle: loc.commandPalette.actionDspSoundTouchSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onSetDspEngine('SoundTouch');
          onClose();
        },
      },
      {
        id: 'action-dsp-reset',
        type: 'action',
        title: loc.commandPalette.actionDspReset,
        subtitle: loc.commandPalette.actionDspResetSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onResetDsp();
          onClose();
        },
      },
      {
        id: 'action-scan-replaygain',
        type: 'action',
        title: loc.commandPalette.actionScanReplaygain,
        subtitle: loc.commandPalette.actionScanReplaygainSubtitle,
        icon: <Activity size={18} />,
        onExecute: () => {
          onOpenReplayGainScanner();
          onClose();
        },
      },
      // Tab navigation
      {
        id: 'action-nav-player',
        type: 'action',
        title: loc.commandPalette.actionNavPlayer,
        subtitle: loc.commandPalette.actionNavPlayerSubtitle,
        icon: <Music size={18} />,
        badge: '1',
        onExecute: () => {
          onSelectTab('player');
          onClose();
        },
      },
      {
        id: 'action-nav-library',
        type: 'action',
        title: loc.commandPalette.actionNavLibrary,
        subtitle: loc.commandPalette.actionNavLibrarySubtitle,
        icon: <Layers size={18} />,
        badge: '2',
        onExecute: () => {
          onSelectTab('library');
          onClose();
        },
      },
      {
        id: 'action-nav-dsp',
        type: 'action',
        title: loc.commandPalette.actionNavDsp,
        subtitle: loc.commandPalette.actionNavDspSubtitle,
        icon: <Sliders size={18} />,
        badge: '3',
        onExecute: () => {
          onSelectTab('dsp');
          onClose();
        },
      },
    ];
  }, [isPlaying, loc, stopAfterCurrent, onTogglePlay, onClose, onNext, onPrevious, onToggleShuffle, onShuffleAll, onOpenAudioPath, onOpenHealthCheck, onToggleStopAfterCurrent, onOpenBigScreen, onOpenSoundscape, onOpenHarmonicSuggester, onOpenAutoEq, onOpenParametricEq, onOpenDynamicsStudio, onSetAmbience, onSetDspEngine, onResetDsp, onOpenReplayGainScanner, onSelectTab]);

}
