import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getTranslations } from '../../i18n';
import { parseBoolean, parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { useKaraokeVocals } from '../../hooks/useKaraokeVocals';
import type { NowPlayingVisualMode } from '../../types/navigation';
import { cn } from '../../utils/cn';
import { BigScreenBackdrop } from './bigscreen/BigScreenBackdrop';
import { BigScreenDock, BigScreenIdleHairline } from './bigscreen/BigScreenDock';
import { BigScreenHud } from './bigscreen/BigScreenHud';
import { BigScreenSidePanel } from './bigscreen/BigScreenSidePanel';
import { BigScreenStage } from './bigscreen/BigScreenStage';
import { BigScreenUpNextToast } from './bigscreen/BigScreenUpNextToast';
import {
  BIG_SCREEN_AMBIENT_SPECTRUM,
  BIG_SCREEN_BACKDROPS,
  BIG_SCREEN_SIDE_PANELS,
  cycleBackdropMode,
  cycleVisualMode,
  isTextInputTarget,
  resolveBigScreenShortcut,
  type BigScreenAmbientSpectrum,
  type BigScreenBackdropMode,
  type BigScreenSidePanel as BigScreenSidePanelKind,
} from './bigscreen/bigScreenModel';
import type { BigScreenViewProps } from './bigscreen/bigScreenTypes';

export type { BigScreenViewProps } from './bigscreen/bigScreenTypes';

const HUD_AUTO_HIDE_MS = 3500;

export const BigScreenView: React.FC<BigScreenViewProps> = React.memo((props) => {
  const {
    title,
    artist,
    album,
    coverUrl,
    trackPath,
    trackId = null,
    isRadioStream = false,
    isPlaying,
    positionMs,
    durationMs,
    currentLang = 'en',
    ambienceMode = 'off',
    ambienceOpacity = 0.5,
    onSeek,
    onNext,
    onClose,
    visualMode: controlledVisualMode,
    onVisualModeChange,
  } = props;

  const t = getTranslations(currentLang);
  const [showHud, setShowHud] = useState(true);
  const [localVisualMode, setLocalVisualMode] = useState<NowPlayingVisualMode>('cover');
  const visualMode = controlledVisualMode ?? localVisualMode;
  const handleVisualModeChange = useCallback(
    (mode: NowPlayingVisualMode) => {
      if (onVisualModeChange) {
        onVisualModeChange(mode);
      } else {
        setLocalVisualMode(mode);
      }
    },
    [onVisualModeChange],
  );

  const [backdropMode, setBackdropMode] = usePersistedState<BigScreenBackdropMode>(
    'auralune_bigscreen_backdrop',
    'cover-aura',
    { parse: parseOneOf(BIG_SCREEN_BACKDROPS) },
  );
  const [ambienceEnabled, setAmbienceEnabled] = usePersistedState<boolean>(
    'auralune_bigscreen_ambience',
    true,
    { parse: parseBoolean },
  );
  const [ambientSpectrum, setAmbientSpectrum] = usePersistedState<BigScreenAmbientSpectrum>(
    'auralune_bigscreen_ambient_spectrum',
    'ribbon',
    { parse: parseOneOf(BIG_SCREEN_AMBIENT_SPECTRUM) },
  );
  const [pinHud, setPinHud] = usePersistedState<boolean>(
    'auralune_bigscreen_pin_hud',
    false,
    { parse: parseBoolean },
  );
  const [sidePanel, setSidePanel] = usePersistedState<BigScreenSidePanelKind>(
    'auralune_bigscreen_side_panel',
    'lyrics',
    { parse: parseOneOf(BIG_SCREEN_SIDE_PANELS) },
  );

  const vocals = useKaraokeVocals(sidePanel === 'karaoke', trackId);
  const hasSidePanel = sidePanel !== 'none';

  const hideTimerRef = useRef<number | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const pinHudRef = useRef(pinHud);
  const visualModeRef = useRef(visualMode);
  const handleVisualModeChangeRef = useRef(handleVisualModeChange);
  const isHoveringChromeRef = useRef(false);
  const isFocusInChromeRef = useRef(false);
  const isPopoverOpenRef = useRef(false);
  const isInteractingRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    isPlayingRef.current = isPlaying;
    pinHudRef.current = pinHud;
    visualModeRef.current = visualMode;
    handleVisualModeChangeRef.current = handleVisualModeChange;
    onCloseRef.current = onClose;
  });

  const resetHideTimer = useCallback(() => {
    setShowHud(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (pinHudRef.current || !isPlayingRef.current) {
      return;
    }
    hideTimerRef.current = window.setTimeout(() => {
      const hasOpenModal = typeof document !== 'undefined' && Boolean(document.querySelector('[role="dialog"]'));
      if (
        isPlayingRef.current &&
        !pinHudRef.current &&
        !isHoveringChromeRef.current &&
        !isFocusInChromeRef.current &&
        !isPopoverOpenRef.current &&
        !isInteractingRef.current &&
        !hasOpenModal
      ) {
        setShowHud(false);
      }
    }, HUD_AUTO_HIDE_MS);
  }, []);

  useEffect(() => {
    resetHideTimer();
  }, [isPlaying, pinHud, resetHideTimer]);

  const handleChromePointerEnter = useCallback(() => {
    isHoveringChromeRef.current = true;
    resetHideTimer();
  }, [resetHideTimer]);

  const handleChromePointerLeave = useCallback(() => {
    isHoveringChromeRef.current = false;
    resetHideTimer();
  }, [resetHideTimer]);

  const handleChromeFocusCapture = useCallback(() => {
    isFocusInChromeRef.current = true;
    resetHideTimer();
  }, [resetHideTimer]);

  const handleChromeBlurCapture = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !e.currentTarget.contains(next)) {
        isFocusInChromeRef.current = false;
        resetHideTimer();
      }
    },
    [resetHideTimer],
  );

  const handlePopoverOpenChange = useCallback(
    (open: boolean) => {
      isPopoverOpenRef.current = open;
      resetHideTimer();
    },
    [resetHideTimer],
  );

  const handleInteractingChange = useCallback(
    (interacting: boolean) => {
      isInteractingRef.current = interacting;
      resetHideTimer();
    },
    [resetHideTimer],
  );

  const handleTogglePinHud = useCallback(() => {
    setPinHud((prev) => !prev);
  }, [setPinHud]);

  const handleToggleAmbienceEnabled = useCallback(() => {
    setAmbienceEnabled((prev) => !prev);
  }, [setAmbienceEnabled]);

  const handleToggleAmbientSpectrum = useCallback(() => {
    setAmbientSpectrum((prev) => (prev === 'ribbon' ? 'off' : 'ribbon'));
  }, [setAmbientSpectrum]);

  const handleCloseSidePanel = useCallback(() => {
    setSidePanel('none');
  }, [setSidePanel]);

  useEffect(() => {
    const handleMouseMove = () => resetHideTimer();
    window.addEventListener('mousemove', handleMouseMove);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTextInputTarget(e.target)) return;
      const shortcut = resolveBigScreenShortcut(e);
      if (!shortcut) return;

      // Let open modals or popovers own Escape and block background cinema shortcuts.
      if (isPopoverOpenRef.current || Boolean(document.querySelector('[role="dialog"]'))) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      switch (shortcut) {
        case 'close':
          onCloseRef.current();
          return;
        case 'cycleVisual':
          handleVisualModeChangeRef.current(cycleVisualMode(visualModeRef.current));
          resetHideTimer();
          return;
        case 'toggleLyrics':
          setSidePanel((prev) => (prev === 'lyrics' ? 'none' : 'lyrics'));
          resetHideTimer();
          return;
        case 'toggleKaraoke':
          setSidePanel((prev) => (prev === 'karaoke' ? 'none' : 'karaoke'));
          resetHideTimer();
          return;
        case 'toggleQueue':
          setSidePanel((prev) => (prev === 'queue' ? 'none' : 'queue'));
          resetHideTimer();
          return;
        case 'cycleBackdrop':
          setBackdropMode((prev) => cycleBackdropMode(prev));
          resetHideTimer();
          return;
        case 'togglePinHud':
          setPinHud((prev) => !prev);
          return;
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('keydown', handleKeyDown, true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [resetHideTimer, setBackdropMode, setPinHud, setSidePanel]);

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 overflow-hidden text-fg',
        showHud ? 'cursor-default' : 'cursor-none',
      )}
    >
      {/* Dynamic Ambient Backdrop + optional Ambience FX + optional edge spectrum ribbon */}
      <BigScreenBackdrop
        mode={backdropMode}
        coverUrl={coverUrl}
        isPlaying={isPlaying}
        ambienceMode={ambienceMode}
        ambienceOpacity={ambienceOpacity}
        ambienceEnabled={ambienceEnabled}
        ambientSpectrum={ambientSpectrum}
        currentLang={currentLang}
      />

      {/* Floating Top Glass HUD */}
      <BigScreenHud
        {...props}
        showHud={showHud}
        pinHud={pinHud}
        onTogglePinHud={handleTogglePinHud}
        t={t}
        sidePanel={sidePanel}
        onSelectSidePanel={setSidePanel}
        backdropMode={backdropMode}
        onSelectBackdropMode={setBackdropMode}
        ambienceMode={ambienceMode}
        ambienceEnabled={ambienceEnabled}
        onToggleAmbienceEnabled={handleToggleAmbienceEnabled}
        ambientSpectrum={ambientSpectrum}
        onToggleAmbientSpectrum={handleToggleAmbientSpectrum}
        onPopoverOpenChange={handlePopoverOpenChange}
        onPointerEnter={handleChromePointerEnter}
        onPointerLeave={handleChromePointerLeave}
        onFocusCapture={handleChromeFocusCapture}
        onBlurCapture={handleChromeBlurCapture}
      />

      {/* Full-viewport Cinema Stage */}
      <div className="relative z-10 flex size-full min-h-0 items-center justify-center px-[clamp(1.25rem,3.5vw,3.5rem)] py-[clamp(1rem,2.5vh,2rem)]">
        <div
          className={cn(
            'grid size-full min-h-0 items-center gap-[clamp(1.25rem,3vw,3.5rem)]',
            hasSidePanel ? 'grid-cols-1 lg:grid-cols-[minmax(21rem,42%)_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]',
          )}
        >
          <BigScreenStage
            props={props}
            t={t}
            visualMode={visualMode}
            onVisualModeChange={handleVisualModeChange}
            hasSidePanel={hasSidePanel}
            showHud={showHud}
          />

          {sidePanel !== 'none' && (
            <div className="relative h-full max-h-[80vh] min-h-[min(14rem,32vh)] min-w-0 self-center">
              <div className="absolute inset-0 min-w-0 overflow-hidden">
                <BigScreenSidePanel
                  panel={sidePanel}
                  title={title}
                  artist={artist}
                  album={album}
                  trackPath={trackPath}
                  durationMs={durationMs}
                  positionMs={positionMs}
                  currentLang={currentLang}
                  vocals={vocals}
                  props={props}
                  t={t}
                  onSeek={onSeek}
                  onClose={handleCloseSidePanel}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Bottom Glass Transport Dock */}
      <BigScreenDock
        {...props}
        showHud={showHud}
        t={t}
        ambientSpectrum={ambientSpectrum}
        onToggleAmbientSpectrum={handleToggleAmbientSpectrum}
        onInteractingChange={handleInteractingChange}
        onPointerEnter={handleChromePointerEnter}
        onPointerLeave={handleChromePointerLeave}
        onFocusCapture={handleChromeFocusCapture}
        onBlurCapture={handleChromeBlurCapture}
      />

      {/* 2 px Zen progress hairline shown while HUD is hidden */}
      <BigScreenIdleHairline
        fallbackPositionMs={positionMs}
        durationMs={durationMs}
        visible={!showHud && isPlaying}
        isRadioStream={isRadioStream}
      />

      {/* 10 s end-of-track "Up Next" toast during Zen playback */}
      <BigScreenUpNextToast
        enabled={isPlaying && !showHud && sidePanel !== 'queue' && !isRadioStream}
        fallbackPositionMs={positionMs}
        durationMs={durationMs}
        isRadioStream={isRadioStream}
        queue={props.queue}
        tracks={props.tracks}
        albums={props.albums}
        onNext={onNext}
        t={t}
      />
    </div>
  );
});
