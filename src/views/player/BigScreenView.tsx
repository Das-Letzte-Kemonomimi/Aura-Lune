import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getTranslations } from '../../i18n';
import { parseBoolean, parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import { useKaraokeVocals } from '../../hooks/useKaraokeVocals';
import { useStageSize } from '../../hooks/useStageSize';
import { SpectrumVisualizer } from '../../components/player/SpectrumVisualizer';
import { cn } from '../../utils/cn';
import { BigScreenBackdrop } from './bigscreen/BigScreenBackdrop';
import { BigScreenHud } from './bigscreen/BigScreenHud';
import { BigScreenSidePanel } from './bigscreen/BigScreenSidePanel';
import { BigScreenStage } from './bigscreen/BigScreenStage';
import { BigScreenUnit } from './bigscreen/BigScreenUnit';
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

/** The full player: the Now Playing unit across the whole screen, with a panel beside the deck. */
export const BigScreenView: React.FC<BigScreenViewProps> = React.memo((allProps) => {
  // The countdown changes every second; only the lamps get it.
  const { sleepTimerRemainingSec, sleepTimerTargetMode, ...props } = allProps;
  const {
    status,
    title,
    artist,
    album,
    coverUrl,
    trackPath,
    isRadioStream = false,
    currentLang = 'en',
    ambienceMode = 'off',
    ambienceOpacity = 0.5,
    onNext,
    onClose,
    visualMode,
    onVisualModeChange,
  } = props;
  const isPlaying = status.state === 'Playing';

  const rootRef = useRef<HTMLDivElement>(null);
  const stageSize = useStageSize(rootRef);

  const t = getTranslations(currentLang);
  const [showHud, setShowHud] = useState(true);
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

  const vocals = useKaraokeVocals(sidePanel === 'karaoke', status.current_track?.track_id ?? null);
  // Without room for both, an open panel takes the place of the deck.
  const showDeck = sidePanel === 'none' || stageSize !== 'stack';

  const hideTimerRef = useRef<number | null>(null);
  const isPlayingRef = useRef(isPlaying);
  const pinHudRef = useRef(pinHud);
  const visualModeRef = useRef(visualMode);
  const onVisualModeChangeRef = useRef(onVisualModeChange);
  const isHoveringChromeRef = useRef(false);
  const isFocusInChromeRef = useRef(false);
  const isPopoverOpenRef = useRef(false);
  const isInteractingRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    isPlayingRef.current = isPlaying;
    pinHudRef.current = pinHud;
    visualModeRef.current = visualMode;
    onVisualModeChangeRef.current = onVisualModeChange;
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

  const chromeHandlers = useMemo<React.HTMLAttributes<HTMLDivElement>>(
    () => ({
      onPointerEnter: handleChromePointerEnter,
      onPointerLeave: handleChromePointerLeave,
      onFocusCapture: handleChromeFocusCapture,
      onBlurCapture: handleChromeBlurCapture,
    }),
    [handleChromePointerEnter, handleChromePointerLeave, handleChromeFocusCapture, handleChromeBlurCapture],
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

      if (shortcut === 'close' && isInteractingRef.current) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      switch (shortcut) {
        case 'close':
          onCloseRef.current();
          return;
        case 'cycleVisual':
          onVisualModeChangeRef.current(cycleVisualMode(visualModeRef.current));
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
      ref={rootRef}
      data-size={stageSize}
      className={cn(
        'group/stage fixed inset-0 z-50 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden px-[clamp(0.75rem,2.5vw,2.5rem)] py-3 text-fg short:gap-2 short:py-2',
        showHud ? 'cursor-default' : 'cursor-none',
      )}
    >
      <BigScreenBackdrop
        mode={backdropMode}
        coverUrl={coverUrl}
        isPlaying={isPlaying}
        ambienceMode={ambienceMode}
        ambienceOpacity={ambienceOpacity}
        ambienceEnabled={ambienceEnabled}
      />

      <BigScreenHud
        isRadioStream={isRadioStream}
        activeDspVibe={props.activeDspVibe}
        visualMode={visualMode}
        onVisualModeChange={onVisualModeChange}
        onCreateStemProject={props.onCreateStemProject}
        onMatchCover={props.onMatchCover}
        onUploadCover={props.onUploadCover}
        onApplyDspVibe={props.onApplyDspVibe}
        onClose={onClose}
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
        chromeHandlers={chromeHandlers}
      />

      <div className="relative z-10 min-h-0">
        {/* Rises from the top edge of the unit, behind the deck and the panel. */}
        {ambientSpectrum === 'ribbon' && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-3 opacity-35 short:-bottom-2">
            <SpectrumVisualizer minimal isPlaying={isPlaying} currentLang={currentLang} className="h-14 w-full" />
          </div>
        )}

        <div
          className={cn(
            'relative grid size-full min-h-0 grid-rows-[minmax(0,1fr)] gap-[clamp(1rem,3vw,3.5rem)]',
            showDeck && sidePanel !== 'none' ? 'grid-cols-[minmax(0,42fr)_minmax(0,58fr)]' : 'grid-cols-[minmax(0,1fr)]',
          )}
        >
          {showDeck && (
            <BigScreenStage
              status={status}
              title={title}
              artist={artist}
              coverUrl={coverUrl}
              isCoverLoading={props.isCoverLoading}
              activeTrackKeyBpm={props.activeTrackKeyBpm}
              currentPlayingTrack={props.currentPlayingTrack}
              dspBadgeTitle={props.dspBadgeTitle}
              currentLang={currentLang}
              visualMode={visualMode}
              vinylRpm={props.vinylRpm}
              onVinylRpmChange={props.onVinylRpmChange}
              tapeType={props.tapeType}
              onTapeTypeChange={props.onTapeTypeChange}
              tapeSpeed={props.tapeSpeed}
              onTapeSpeedChange={props.onTapeSpeedChange}
              onPlayPause={props.onPlayPause}
              onOpenLoFiModal={props.onOpenLoFiModal}
              t={t}
              showHud={showHud}
            />
          )}
          {sidePanel !== 'none' && (
            <div className="min-h-0 min-w-0 overflow-hidden">
              <BigScreenSidePanel
                panel={sidePanel}
                status={status}
                title={title}
                artist={artist}
                album={album}
                trackPath={trackPath}
                currentLang={currentLang}
                queue={props.queue}
                tracks={props.tracks}
                albums={props.albums}
                infinityQueue={props.infinityQueue}
                onPlayQueueIndex={props.onPlayQueueIndex}
                onCreateStemProject={props.onCreateStemProject}
                onSeek={props.onSeek}
                vocals={vocals}
                t={t}
                showHud={showHud}
                onClose={handleCloseSidePanel}
              />
            </div>
          )}
        </div>

        {/* Names the next song in the last 10 seconds, while the controls are hidden. */}
        <BigScreenUpNextToast
          enabled={isPlaying && !showHud && sidePanel !== 'queue' && !isRadioStream}
          fallbackPositionMs={status.position_ms}
          durationMs={status.duration_ms}
          isRadioStream={isRadioStream}
          queue={props.queue}
          tracks={props.tracks}
          albums={props.albums}
          onNext={onNext}
          t={t}
        />
      </div>

      <BigScreenUnit
        status={status}
        title={title}
        artist={artist}
        currentPlayingTrack={props.currentPlayingTrack}
        currentAlbum={props.currentAlbum}
        isRadioStream={isRadioStream}
        cleanLiveTitle={props.cleanLiveTitle}
        nowPlayingPlaylist={props.nowPlayingPlaylist}
        handleOpenAlbumInLibrary={props.handleOpenAlbumInLibrary}
        activeTrackKeyBpm={props.activeTrackKeyBpm}
        dspCombination={props.dspCombination}
        currentLang={currentLang}
        waveformPeaks={props.waveformPeaks}
        waveformBands={props.waveformBands}
        waveformZoom={props.waveformZoom}
        isWaveformLoading={props.isWaveformLoading}
        loopPointA={props.loopPointA}
        loopPointB={props.loopPointB}
        currentBookmark={props.currentBookmark}
        trackBookmarks={props.trackBookmarks}
        onSeek={props.onSeek}
        onSeekPreview={props.onSeekPreview}
        onSeekCommit={props.onSeekCommit}
        onSeekCancel={props.onSeekCancel}
        setIsAudioPathModalOpen={props.setIsAudioPathModalOpen}
        setIsLoopEditorOpen={props.setIsLoopEditorOpen}
        handleToggleStopAfterCurrent={props.handleToggleStopAfterCurrent}
        handleCancelSleepTimer={props.handleCancelSleepTimer}
        showMessage={props.showMessage}
        sleepTimerRemainingSec={sleepTimerRemainingSec}
        sleepTimerTargetMode={sleepTimerTargetMode}
        queue={props.queue}
        volumeUnit={props.volumeUnit}
        onPrev={props.onPrev}
        onPlayPause={props.onPlayPause}
        onNext={onNext}
        onVolumeChange={props.onVolumeChange}
        onToggleMute={props.onToggleMute}
        formatVolumeValue={props.formatVolumeValue}
        onToggleVolumeUnit={props.onToggleVolumeUnit}
        onToggleShuffle={props.onToggleShuffle}
        onCycleLoopMode={props.onCycleLoopMode}
        onSaveBookmark={props.onSaveBookmark}
        onToggleFavorite={props.onToggleFavorite}
        t={t}
        showHud={showHud}
        onInteractingChange={handleInteractingChange}
        chromeHandlers={chromeHandlers}
      />
    </div>
  );
});

BigScreenView.displayName = 'BigScreenView';
