import React, { useEffect, useRef } from 'react';
import { currentPositionMs, currentVolume } from '../state/livePlayback';
import type { AppTab } from '../types/navigation';
import type { PlaybackStatus } from '../types/player';
import { fmt } from '../utils/fmt';
import { isComposingKey } from '../utils/isComposingKey';
import { matchAction, VIEW_ACTION_TABS, type ShortcutActionId } from '../utils/shortcutBindings';
import { formatTime } from '../utils/timeFormat';
import { stepVolumeGain, volumeStepSize, type VolumeCurve } from '../utils/volumeCurve';
import type { Messenger } from './useAttempt';
import { useNavTabs } from './useNavTabs';
import { useShortcutBindings } from './useShortcutBindings';
import { useWindowEvent } from './useWindowEvent';

type SetOpen = (open: boolean) => void;
type ToggleOpen = (change: (isOpen: boolean) => boolean) => void;

export interface UseHotkeysManagerProps extends Messenger {
  /** `false` while the first-run setup covers the app: no shortcut may act behind it. */
  enabled?: boolean;
  statusRef: React.RefObject<PlaybackStatus>;
  handlePlayPause: () => void;
  handleNext: () => void;
  handlePrevious: () => void;
  handleSeek: (ms: number) => void;
  handleVolumeChange: (vol: number) => void;
  /** Mute / unmute that remembers the last level. */
  handleToggleMute: () => void;
  /** Slider curve: the arrow keys step the slider position, not the gain. */
  volumeCurve: VolumeCurve;
  handleToggleShuffle: () => void;
  handleCycleLoopMode: () => void;
  handlePitchChange: (st: number) => void;
  handleTempoChange: (t: number) => void;
  handleResetDsp: () => void;
  toggleMiniPlayer: () => void;
  setIsBigScreen: SetOpen & ToggleOpen;
  setIsSettingsOpen: SetOpen;
  setIsQueueOpen: SetOpen;
  setIsQuickLoadOpen: SetOpen;
  setShowPlaylistModal: SetOpen;
  setIsScanFolderOpen: SetOpen;
  setIsShortcutsModalOpen: SetOpen & ToggleOpen;
  setIsCommandPaletteOpen: ToggleOpen;
  /** Switches Now Playing between queue and lyrics; from another view, opens the lyrics there. */
  handleToggleLyrics: () => void;
  /** The queue tab on Now Playing, the queue drawer everywhere else. */
  handleShowQueue: () => void;
  handleNextVisualizer: () => void;
  setLoopPointA: (v: number | null) => void;
  setLoopPointB: (v: number | null) => void;
  setActiveTab: (tab: AppTab) => void;
  handleIncreaseScale: () => void;
  handleDecreaseScale: () => void;
  handleResetScale: () => void;
  formatVolumeValue: (vol: number) => string;
  librarySearchInputRef: React.RefObject<HTMLInputElement | null>;
}

const SEEK_STEP_MS = 5000;

/** Actions that do not switch to a view; Escape closes things on its own. */
type HandledAction = Exclude<ShortcutActionId, `go${string}` | 'close'>;

const isSlider = (element: HTMLElement | null): boolean =>
  element instanceof HTMLInputElement && element.type === 'range';

/** Whether the keys belong to a field the user types or chooses in. */
const takesKeys = (element: HTMLElement | null): boolean =>
  element !== null && !isSlider(element) && (element.matches('input, textarea, select') || element.isContentEditable);

/** The keyboard shortcuts of the whole app. */
export function useHotkeysManager(props: UseHotkeysManagerProps) {
  const { statusRef, showMessage, loc } = props;
  const { bindings } = useShortcutBindings();
  const { hiddenTabs } = useNavTabs();
  const focusTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(focusTimerRef.current), []);

  const position = () => currentPositionMs(statusRef.current.position_ms);

  const seekTo = (ms: number, message: string) => {
    props.handleSeek(ms);
    showMessage(fmt(message, formatTime(ms)));
  };
  /** Moves the slider position on the user's volume curve. */
  const stepVolume = (step: number) => {
    const volume = stepVolumeGain(currentVolume(statusRef.current.volume), step, props.volumeCurve);
    props.handleVolumeChange(volume);
    showMessage(fmt(loc.notifications.volumeMsg, props.formatVolumeValue(volume)));
  };
  const stepPitch = (semitones: number) => {
    const pitch = statusRef.current.pitch_semitones + semitones;
    props.handlePitchChange(Math.min(12, Math.max(-12, pitch)));
  };
  const stepTempo = (step: number) => {
    const tempo = Math.round((statusRef.current.tempo_ratio + step) * 100) / 100;
    props.handleTempoChange(Math.min(3, Math.max(0.25, tempo)));
  };

  const handlers: Partial<Record<ShortcutActionId, (e: KeyboardEvent) => void>> = {
    playPause: props.handlePlayPause,
    seekForward: () => {
      const end = statusRef.current.duration_ms || 3_600_000;
      seekTo(Math.min(end, position() + SEEK_STEP_MS), loc.notifications.seekForwardMsg);
    },
    seekBack: () => seekTo(Math.max(0, position() - SEEK_STEP_MS), loc.notifications.seekBackMsg),
    volumeUp: (e) => stepVolume(volumeStepSize(e)),
    volumeDown: (e) => stepVolume(-volumeStepSize(e)),
    mute: () => {
      const wasMuted = currentVolume(statusRef.current.volume) === 0;
      props.handleToggleMute();
      showMessage(wasMuted ? loc.notifications.unmutedMsg : loc.notifications.mutedMsg);
    },
    miniPlayer: props.toggleMiniPlayer,
    fullscreen: () => props.setIsBigScreen((prev) => !prev),
    nextTrack: props.handleNext,
    previousTrack: props.handlePrevious,
    shuffle: props.handleToggleShuffle,
    loop: props.handleCycleLoopMode,
    queue: props.handleShowQueue,
    lyrics: props.handleToggleLyrics,
    nextVisualizer: props.handleNextVisualizer,
    pitchDown: () => stepPitch(-1),
    pitchUp: () => stepPitch(1),
    tempoDown: () => stepTempo(-0.05),
    tempoUp: () => stepTempo(0.05),
    resetDsp: props.handleResetDsp,
    loopA: () => props.setLoopPointA(position()),
    loopB: () => props.setLoopPointB(position()),
    loopClear: () => {
      props.setLoopPointA(null);
      props.setLoopPointB(null);
    },
    toggleHelp: () => props.setIsShortcutsModalOpen((prev) => !prev),
    commandPalette: () => props.setIsCommandPaletteOpen((prev) => !prev),
    openSettings: () => props.setIsSettingsOpen(true),
    zoomIn: props.handleIncreaseScale,
    zoomOut: props.handleDecreaseScale,
    resetScale: props.handleResetScale,
    searchLibrary: () => {
      props.setActiveTab('library');
      clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => props.librarySearchInputRef.current?.focus(), 50);
    },
  } satisfies Record<HandledAction, (e: KeyboardEvent) => void>;

  /** Escape closes dialogs, the queue drawer and the big screen, and leaves the focused field. */
  const closeAll = (focused: HTMLElement | null) => {
    focused?.blur();
    props.setIsBigScreen(false);
    props.setIsSettingsOpen(false);
    props.setIsQueueOpen(false);
    props.setIsQuickLoadOpen(false);
    props.setShowPlaylistModal(false);
    props.setIsScanFolderOpen(false);
    props.setIsShortcutsModalOpen(false);
  };

  useWindowEvent(
    'keydown',
    (e) => {
      // Escape and the other keys of an input method belong to the text it is composing.
      if (isComposingKey(e)) return;
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (e.key === 'Escape') {
        closeAll(focused);
        return;
      }
      if (takesKeys(focused)) return;
      const action = matchAction(e, bindings);
      if (!action) return;

      const tab = VIEW_ACTION_TABS[action];
      const openTab = () => {
        // A view the user hid from the navigation is skipped.
        if (tab && !hiddenTabs.has(tab)) props.setActiveTab(tab);
      };
      const run = tab ? openTab : handlers[action];
      if (!run) return;
      e.preventDefault();
      // A focused slider would move with the arrow keys as well, so it gives them up.
      if (isSlider(focused)) focused?.blur();
      run(e);
    },
    { enabled: props.enabled },
  );
}
