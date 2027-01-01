import React, { useCallback, useEffect, useRef } from 'react';
import { SpectrumVisualizer } from '../../components/player/SpectrumVisualizer';
import { useKaraokeVocals } from '../../hooks/useKaraokeVocals';
import { useStableCallback } from '../../hooks/useStableCallback';
import { useStageSize } from '../../hooks/useStageSize';
import { cn } from '../../utils/cn';
import { BigScreenBackdrop } from './bigscreen/BigScreenBackdrop';
import { BigScreenHud } from './bigscreen/BigScreenHud';
import { BigScreenSidePanel } from './bigscreen/BigScreenSidePanel';
import { BigScreenStage } from './bigscreen/BigScreenStage';
import { BigScreenUnit } from './bigscreen/BigScreenUnit';
import { BigScreenUpNextToast } from './bigscreen/BigScreenUpNextToast';
import {
  cycleBackdropMode,
  cycleVisualMode,
  hasOpenDialog,
  isTextInputTarget,
  resolveBigScreenShortcut,
  type BigScreenShortcutAction,
} from './bigscreen/bigScreenModel';
import type { BigScreenViewProps } from './bigscreen/bigScreenTypes';
import { useBigScreenLook } from './bigscreen/useBigScreenLook';
import { useHudVisibility } from './bigscreen/useHudVisibility';
import { isStreamTrack } from './sections/playerMoreModel';

/** The full player: the Now Playing unit across the whole screen, with a panel beside the deck. */
export const BigScreenView: React.FC<BigScreenViewProps> = React.memo((allProps) => {
  // The countdown changes every second; only the lamps get it.
  const { sleepTimerRemainingSec, sleepTimerTargetMode, onClose, ...props } = allProps;
  const { status, queue, loc, language, nowPlayingVisualMode, handleSelectNowPlayingVisualMode } = props;
  const isPlaying = status.state === 'Playing';
  const isRadioStream = isStreamTrack(status, props.filePath);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageSize = useStageSize(rootRef);
  const look = useBigScreenLook();
  const { sidePanel, setSidePanel } = look;
  const closePanel = useCallback(() => setSidePanel('none'), [setSidePanel]);
  const { isVisible: showHud, wake, hold, isHeldBy, chromeHandlers } = useHudVisibility(isPlaying, look.pinHud);

  const vocals = useKaraokeVocals(sidePanel === 'karaoke', status.current_track?.track_id ?? null);
  // Without room for both, an open panel takes the place of the deck.
  const showDeck = sidePanel === 'none' || stageSize !== 'stack';

  const actions: Record<BigScreenShortcutAction, () => void> = {
    close: onClose,
    cycleVisual: () => handleSelectNowPlayingVisualMode(cycleVisualMode(nowPlayingVisualMode)),
    toggleLyrics: () => look.togglePanel('lyrics'),
    toggleKaraoke: () => look.togglePanel('karaoke'),
    toggleQueue: () => look.togglePanel('queue'),
    cycleBackdrop: () => look.setBackdropMode(cycleBackdropMode),
    togglePinHud: () => look.setPinHud((pinned) => !pinned),
  };
  const onKeyDown = useStableCallback((e: KeyboardEvent) => {
    if (isTextInputTarget(e.target)) return;
    const shortcut = resolveBigScreenShortcut(e);
    // An open menu or dialog owns Escape, and no shortcut acts behind it.
    if (!shortcut || isHeldBy('menu') || hasOpenDialog()) return;
    // Escape during a drag on the waveform cancels the drag.
    if (shortcut === 'close' && isHeldBy('press')) return;
    e.preventDefault();
    e.stopPropagation();
    wake();
    actions[shortcut]();
  });
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onKeyDown]);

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
        mode={look.backdropMode}
        coverUrl={props.currentCover}
        isPlaying={isPlaying}
        ambienceMode={look.ambienceEnabled ? props.ambienceMode : 'off'}
        ambienceOpacity={props.ambienceOpacity}
      />

      <BigScreenHud
        {...props}
        look={look}
        showHud={showHud}
        canEditCover={!isRadioStream && !props.currentAlbum?.is_placeholder}
        onClose={onClose}
        onHold={hold}
        chromeHandlers={chromeHandlers}
      />

      <div className="relative z-10 min-h-0">
        {/* Rises from the top edge of the unit, behind the deck and the panel. */}
        {look.ambientSpectrum === 'ribbon' && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -bottom-3 opacity-35 short:-bottom-2">
            <SpectrumVisualizer minimal isPlaying={isPlaying} currentLang={language} className="h-14 w-full" />
          </div>
        )}

        <div
          className={cn(
            'relative grid size-full min-h-0 grid-rows-[minmax(0,1fr)] gap-[clamp(1rem,3vw,3.5rem)]',
            showDeck && sidePanel !== 'none' ? 'grid-cols-[minmax(0,42fr)_minmax(0,58fr)]' : 'grid-cols-[minmax(0,1fr)]',
          )}
        >
          {showDeck && <BigScreenStage {...props} showHud={showHud} />}
          {sidePanel !== 'none' && (
            <div className="min-h-0 min-w-0 overflow-hidden">
              <BigScreenSidePanel
                {...props}
                panel={sidePanel}
                vocals={vocals}
                showHud={showHud}
                onClose={closePanel}
              />
            </div>
          )}
        </div>

        {/* Names the next song in the last 10 seconds, while the controls are hidden. */}
        <BigScreenUpNextToast
          enabled={isPlaying && !showHud && sidePanel !== 'queue' && !isRadioStream}
          status={status}
          queue={queue}
          albums={props.albums}
          onNext={props.handleNext}
          loc={loc}
        />
      </div>

      <BigScreenUnit
        {...props}
        isRadioStream={isRadioStream}
        sleepTimerRemainingSec={sleepTimerRemainingSec}
        sleepTimerTargetMode={sleepTimerTargetMode}
        showHud={showHud}
        onHold={hold}
        chromeHandlers={chromeHandlers}
      />
    </div>
  );
});
