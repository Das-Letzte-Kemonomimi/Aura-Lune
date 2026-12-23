import type { AppTab } from '../types/navigation';
import React, { useEffect, useRef } from "react";
import { currentPositionMs, currentVolume } from "../state/livePlayback";
import type { PlaybackStatus } from "../types/player";
import type { getTranslations } from "../i18n";
import { fmt } from '../utils/fmt';
import { matchAction, VIEW_ACTION_TABS } from '../utils/shortcutBindings';
import { stepVolumeGain, volumeStepSize, type VolumeCurve } from '../utils/volumeCurve';
import { useNavTabs } from './useNavTabs';
import { useShortcutBindings } from './useShortcutBindings';

export interface UseHotkeysManagerProps {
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
  setIsBigScreen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsSettingsOpen: (v: boolean) => void;
  setIsQueueOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setIsQuickLoadOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setShowPlaylistModal: (v: boolean) => void;
  setIsScanFolderOpen: (v: boolean) => void;
  setIsShortcutsModalOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setIsCommandPaletteOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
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
  formatTime: (ms: number) => string;
  formatVolumeValue: (vol: number) => string;
  showMessage: (msg: string, isError?: boolean) => void;
  t: ReturnType<typeof getTranslations>;
  librarySearchInputRef?: React.RefObject<HTMLInputElement | null>;
}

export function useHotkeysManager(props: UseHotkeysManagerProps) {
  const { bindings } = useShortcutBindings();
  const { hiddenTabs } = useNavTabs();

  // The keyboard listener is registered once; the handler reads the latest props, keys and hidden
  // views from refs. The effect used to have an empty dependency list, which froze the values from
  // the first render (e.g. the translations after a language change and the volume unit format).
  const propsRef = useRef(props);
  const liveRef = useRef({ bindings, hiddenTabs });
  useEffect(() => {
    propsRef.current = props;
    liveRef.current = { bindings, hiddenTabs };
  });

  useEffect(() => {
    let focusTimer: ReturnType<typeof setTimeout> | null = null;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (propsRef.current.enabled === false) return;
      const {
        statusRef,
        handlePlayPause,
        handleNext,
        handlePrevious,
        handleSeek,
        handleVolumeChange,
        handleToggleMute,
        volumeCurve,
        handleToggleShuffle,
        handleCycleLoopMode,
        handlePitchChange,
        handleTempoChange,
        handleResetDsp,
        toggleMiniPlayer,
        setIsBigScreen,
        setIsSettingsOpen,
        setIsQueueOpen,
        setIsQuickLoadOpen,
        setShowPlaylistModal,
        setIsScanFolderOpen,
        setIsShortcutsModalOpen,
        setIsCommandPaletteOpen,
        handleToggleLyrics,
        handleShowQueue,
        handleNextVisualizer,
        setLoopPointA,
        setLoopPointB,
        setActiveTab,
        handleIncreaseScale,
        handleDecreaseScale,
        handleResetScale,
        formatTime,
        formatVolumeValue,
        showMessage,
        t,
        librarySearchInputRef,
      } = propsRef.current;
      const { bindings: activeBindings, hiddenTabs: hidden } = liveRef.current;
      const activeEl = document.activeElement as HTMLElement | null;
      const activeTag = (activeEl?.tagName || '').toLowerCase();
      const isRangeInput = activeTag === 'input' && (activeEl as HTMLInputElement)?.type === 'range';
      const isTextInput =
        (activeTag === 'input' && !isRangeInput) ||
        activeTag === 'textarea' ||
        activeTag === 'select' ||
        activeEl?.isContentEditable;

      // Escape closes modals, the queue drawer and full-screen mode, or removes focus from text fields
      if (e.key === 'Escape') {
        setIsBigScreen(false);
        if (activeEl) {
          activeEl.blur();
        }
        setIsSettingsOpen(false);
        setIsQueueOpen(false);
        setIsQuickLoadOpen(false);
        setShowPlaylistModal(false);
        setIsScanFolderOpen(false);
        setIsShortcutsModalOpen(false);
        return;
      }

      // While the user is typing, player shortcuts are not intercepted
      if (isTextInput) {
        return;
      }

      const action = matchAction(e, activeBindings);
      if (!action) return;

      // When a slider is focused (a range input, e.g. the volume, seek or DSP parameter slider),
      // the arrow keys natively change its value by 1%. Focus is removed from the slider right away
      // and the default event is blocked, so the global shortcut runs (e.g. volume ±2%, seek ±5s, space).
      if (isRangeInput) {
        e.preventDefault();
        activeEl?.blur();
      }

      switch (action) {
        case 'close':
          return;

        case 'playPause':
          e.preventDefault();
          handlePlayPause();
          return;

        // Seek 5 s
        case 'seekForward': {
          e.preventDefault();
          const currentPos = currentPositionMs(statusRef.current.position_ms);
          const duration = statusRef.current.duration_ms || 3600000;
          const newPos = Math.min(duration, currentPos + 5000);
          handleSeek(newPos);
          showMessage(fmt(t.notifications.seekForwardMsg, formatTime(newPos)));
          return;
        }
        case 'seekBack': {
          e.preventDefault();
          const currentPos = currentPositionMs(statusRef.current.position_ms);
          const newPos = Math.max(0, currentPos - 5000);
          handleSeek(newPos);
          showMessage(fmt(t.notifications.seekBackMsg, formatTime(newPos)));
          return;
        }

        // Slider position ±2% (Shift 0.5%, Ctrl 5%) on the user's volume curve
        case 'volumeUp':
        case 'volumeDown': {
          e.preventDefault();
          const step = action === 'volumeUp' ? volumeStepSize(e) : -volumeStepSize(e);
          const newVol = stepVolumeGain(currentVolume(statusRef.current.volume), step, volumeCurve);
          handleVolumeChange(newVol);
          showMessage(fmt(t.notifications.volumeMsg, formatVolumeValue(newVol)));
          return;
        }

        // Mute / unmute, restoring the level from before the mute
        case 'mute': {
          e.preventDefault();
          const wasMuted = currentVolume(statusRef.current.volume) === 0;
          handleToggleMute();
          showMessage(wasMuted ? t.notifications.unmutedMsg : t.notifications.mutedMsg);
          return;
        }

        case 'miniPlayer':
          e.preventDefault();
          toggleMiniPlayer();
          return;

        // Kiosk / Big Screen full screen
        case 'fullscreen':
          e.preventDefault();
          setIsBigScreen((prev) => !prev);
          return;

        case 'nextTrack':
          e.preventDefault();
          handleNext();
          return;
        case 'previousTrack':
          e.preventDefault();
          handlePrevious();
          return;

        case 'shuffle':
          e.preventDefault();
          handleToggleShuffle();
          return;

        // Cycle the loop mode (Off -> Track -> Queue)
        case 'loop':
          e.preventDefault();
          handleCycleLoopMode();
          return;

        case 'queue':
          e.preventDefault();
          handleShowQueue();
          return;

        case 'lyrics':
          e.preventDefault();
          handleToggleLyrics();
          return;

        case 'nextVisualizer':
          e.preventDefault();
          handleNextVisualizer();
          return;

        // Pitch shift -1 / +1 semitone
        case 'pitchDown':
          e.preventDefault();
          handlePitchChange(Math.max(-12, (statusRef.current.pitch_semitones ?? 0) - 1.0));
          return;
        case 'pitchUp':
          e.preventDefault();
          handlePitchChange(Math.min(12, (statusRef.current.pitch_semitones ?? 0) + 1.0));
          return;

        // Tempo stretch -5% / +5%
        case 'tempoDown':
          e.preventDefault();
          handleTempoChange(Math.max(0.25, Math.round(((statusRef.current.tempo_ratio ?? 1.0) - 0.05) * 100) / 100));
          return;
        case 'tempoUp':
          e.preventDefault();
          handleTempoChange(Math.min(3.0, Math.round(((statusRef.current.tempo_ratio ?? 1.0) + 0.05) * 100) / 100));
          return;

        // Reset the DSP parameters to neutral
        case 'resetDsp':
          e.preventDefault();
          handleResetDsp();
          return;

        // A-B loop points and clearing them
        case 'loopA':
          e.preventDefault();
          setLoopPointA(currentPositionMs(statusRef.current.position_ms));
          return;
        case 'loopB':
          e.preventDefault();
          setLoopPointB(currentPositionMs(statusRef.current.position_ms));
          return;
        case 'loopClear':
          e.preventDefault();
          setLoopPointA(null);
          setLoopPointB(null);
          return;

        // Keyboard shortcuts window
        case 'toggleHelp':
          e.preventDefault();
          setIsShortcutsModalOpen((prev) => !prev);
          return;

        // Command palette / Spotlight
        case 'commandPalette':
          e.preventDefault();
          setIsCommandPaletteOpen((prev) => !prev);
          return;

        case 'openSettings':
          e.preventDefault();
          setIsSettingsOpen(true);
          return;

        // UI scale (zoom)
        case 'zoomIn':
          e.preventDefault();
          handleIncreaseScale();
          return;
        case 'zoomOut':
          e.preventDefault();
          handleDecreaseScale();
          return;
        case 'resetScale':
          e.preventDefault();
          handleResetScale();
          return;

        // Jump to the Library search
        case 'searchLibrary':
          e.preventDefault();
          setActiveTab('library');
          if (focusTimer !== null) clearTimeout(focusTimer);
          focusTimer = setTimeout(() => {
            focusTimer = null;
            librarySearchInputRef?.current?.focus();
          }, 50);
          return;

        // Quickly switch app views (a view the user hid from the navigation is skipped)
        default: {
          const tab = VIEW_ACTION_TABS[action];
          if (!tab) return;
          e.preventDefault();
          if (!hidden.has(tab)) setActiveTab(tab);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (focusTimer !== null) {
        clearTimeout(focusTimer);
      }
    };
  }, []);
}
