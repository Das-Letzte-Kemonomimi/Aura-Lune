import type React from 'react';
import {
  Activity,
  Disc3,
  Download,
  ExternalLink,
  Headphones,
  Layers,
  Maximize2,
  Music,
  Pause,
  Play,
  Radio,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Square,
  Waves,
  Wrench,
} from '../../ui/icons';
import { invoke } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import { requestOpenSettings } from '../../../state/settingsNavigation';
import type { AppTab } from '../../../types/navigation';
import type { DspEngineType } from '../../../types/playback';
import { fmt } from '../../../utils/fmt';
import type { ShortcutActionId } from '../../../utils/shortcutBindings';
import { ambienceName } from '../../../views/player/sections/playerAtmosphereModel';
import { AMBIENCE_MODES, type AmbienceMode } from '../../player/ambienceModes';
import type { CommandItem } from './commandItem';

/** What each effect looks like. Also found by the search. */
const AMBIENCE_SUBTITLES = {
  sakura: 'actionAmbienceSakuraSubtitle',
  momiji: 'actionAmbienceMomijiSubtitle',
  feathers: 'actionAmbienceFeathersSubtitle',
  snow: 'actionAmbienceSnowSubtitle',
  rain: 'actionAmbienceRainSubtitle',
  butterflies: 'actionAmbienceButterfliesSubtitle',
  bubbles: 'actionAmbienceBubblesSubtitle',
  fireflies: 'actionAmbienceFirefliesSubtitle',
  embers: 'actionAmbienceEmbersSubtitle',
  lanterns: 'actionAmbienceLanternsSubtitle',
  bokeh: 'actionAmbienceBokehSubtitle',
  neon_rain: 'actionAmbienceNeonSubtitle',
  matrix_rain: 'actionAmbienceMatrixSubtitle',
  meteor_shower: 'actionAmbienceMeteorSubtitle',
  aurora: 'actionAmbienceAuroraSubtitle',
  fireworks: 'actionAmbienceFireworksSubtitle',
} as const satisfies Record<Exclude<AmbienceMode, 'off'>, keyof Translations['commandPalette']>;

export interface SystemCommandActions {
  isPlaying: boolean;
  stopAfterCurrent: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleShuffle: () => void;
  onShuffleAll: () => void;
  onToggleStopAfterCurrent: () => void;
  onSetAmbience: (mode: AmbienceMode) => void;
  onSetDspEngine: (engine: DspEngineType) => void;
  onResetDsp: () => void;
  onOpenBigScreen: () => void;
  onOpenReplayGainScanner: () => void;
  onOpenSoundscape: () => void;
  onOpenHarmonicSuggester: () => void;
  onOpenAutoEq: () => void;
  onOpenParametricEq: () => void;
  onOpenDynamicsStudio: () => void;
  onOpenAudioPath: () => void;
  onOpenHealthCheck: () => void;
  onSelectTab: (tab: AppTab) => void;
}

/** One command. `badge` is its keys, or a word about what it opens. */
function command(
  id: string,
  Icon: React.ComponentType<{ size: number }>,
  [title, subtitle]: readonly [title: string, subtitle: string],
  run: () => void,
  badge?: string,
): CommandItem {
  return { id: `action-${id}`, type: 'action', title, subtitle, icon: <Icon size={18} />, badge, run };
}

/** The fixed commands of the palette: playback, windows, sound and navigation. */
export function systemCommands(
  actions: SystemCommandActions,
  loc: Translations,
  keysOf: (id: ShortcutActionId) => string,
): CommandItem[] {
  const t = loc.commandPalette;
  const { isPlaying, stopAfterCurrent, onSelectTab, onSetAmbience, onSetDspEngine } = actions;
  const playPause = [isPlaying ? t.actionPause : t.actionPlay, t.actionPlayerControl] as const;
  const stopTitle = stopAfterCurrent ? `${t.actionStopAfterCurrent} • ${t.activeTag}` : t.actionStopAfterCurrent;

  return [
    command('play-pause', isPlaying ? Pause : Play, playPause, actions.onTogglePlay, keysOf('playPause')),
    command('next', SkipForward, [t.actionNext, t.actionNextSubtitle], actions.onNext, keysOf('nextTrack')),
    command('prev', SkipBack, [t.actionPrev, t.actionPrevSubtitle], actions.onPrevious, keysOf('previousTrack')),
    command('shuffle', Shuffle, [t.actionShuffle, t.actionShuffleSubtitle], actions.onToggleShuffle, keysOf('shuffle')),
    command('shuffle-all', Shuffle, [t.actionShuffleAll, t.actionShuffleAllSubtitle], actions.onShuffleAll, '1.0'),
    command('audio-path', Radio, [loc.audioPath.title, t.actionAudioPathSubtitle], actions.onOpenAudioPath),
    command('health-check', Activity, [t.actionHealthCheck, t.actionHealthCheckSubtitle], actions.onOpenHealthCheck),
    {
      ...command(
        'stop-after-current',
        Square,
        [stopTitle, t.actionStopAfterCurrentSubtitle],
        actions.onToggleStopAfterCurrent,
        stopAfterCurrent ? 'ON' : 'OFF',
      ),
      icon: <Square size={18} className={stopAfterCurrent ? 'fill-accent-pink' : undefined} />,
    },
    command(
      'url-import',
      Download,
      [t.actionUrlImport, t.actionUrlImportSubtitle],
      () => onSelectTab('downloads'),
      'yt-dlp',
    ),
    command(
      'downloads-window',
      ExternalLink,
      [loc.downloads.openWindow, loc.downloads.subtitle],
      () => void invoke('open_downloads_window'),
      'yt-dlp',
    ),
    command('external-tools', Wrench, [t.actionExternalTools, t.actionExternalToolsSubtitle], () =>
      requestOpenSettings('tools'),
    ),
    command(
      'big-screen',
      Maximize2,
      [t.actionBigScreen, t.actionBigScreenSubtitle],
      actions.onOpenBigScreen,
      keysOf('fullscreen'),
    ),
    command(
      'soundscape-mixer',
      Waves,
      [t.actionSoundscape, t.actionSoundscapeSubtitle],
      actions.onOpenSoundscape,
      'Ambience',
    ),
    command(
      'harmonic-suggester',
      Disc3,
      [t.actionHarmonicSuggester, t.actionHarmonicSuggesterSubtitle],
      actions.onOpenHarmonicSuggester,
      'DJ / Camelot',
    ),
    command('auto-eq-profiles', Headphones, [t.actionAutoEq, t.actionAutoEqSubtitle], actions.onOpenAutoEq, 'AutoEQ'),
    command(
      'parametric-eq',
      Sliders,
      [t.actionParametricEq, t.actionParametricEqSubtitle],
      actions.onOpenParametricEq,
      'PEQ Studio',
    ),
    command(
      'dynamics-studio',
      Activity,
      [t.actionDynamics, t.actionDynamicsSubtitle],
      actions.onOpenDynamicsStudio,
      'Dynamics',
    ),
    ...AMBIENCE_MODES.filter((mode) => mode !== 'off').map((mode) => ({
      ...command(
        `ambience-${mode}`,
        Sparkles,
        [fmt(t.actionAmbience, ambienceName(loc, mode)), t[AMBIENCE_SUBTITLES[mode]]],
        () => onSetAmbience(mode),
      ),
      keywords: loc.settings.player.ambienceGroup,
    })),
    command('ambience-off', Sparkles, [t.actionAmbienceOff, t.actionAmbienceOffSubtitle], () => onSetAmbience('off')),
    command('dsp-rubberband', Sliders, [t.actionDspRubberBand, t.actionDspRubberBandSubtitle], () =>
      onSetDspEngine('RubberBand'),
    ),
    command('dsp-rubberband-r3', Sliders, [t.actionDspRubberBandR3, t.actionDspRubberBandR3Subtitle], () =>
      onSetDspEngine('RubberBandR3'),
    ),
    command('dsp-soundtouch', Sliders, [t.actionDspSoundTouch, t.actionDspSoundTouchSubtitle], () =>
      onSetDspEngine('SoundTouch'),
    ),
    command('dsp-reset', Sliders, [t.actionDspReset, t.actionDspResetSubtitle], actions.onResetDsp, keysOf('resetDsp')),
    command(
      'scan-replaygain',
      Activity,
      [t.actionScanReplaygain, t.actionScanReplaygainSubtitle],
      actions.onOpenReplayGainScanner,
    ),
    command(
      'nav-player',
      Music,
      [t.actionNavPlayer, t.actionNavPlayerSubtitle],
      () => onSelectTab('player'),
      keysOf('goPlayer'),
    ),
    command(
      'nav-library',
      Layers,
      [t.actionNavLibrary, t.actionNavLibrarySubtitle],
      () => onSelectTab('library'),
      keysOf('goLibrary'),
    ),
    command('nav-dsp', Sliders, [t.actionNavDsp, t.actionNavDspSubtitle], () => onSelectTab('dsp'), keysOf('goDsp')),
  ];
}
