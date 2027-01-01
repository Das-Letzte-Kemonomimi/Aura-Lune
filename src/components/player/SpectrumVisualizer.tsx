import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type Language, getTranslations } from '../../i18n';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { useVisualizerMode } from '../../hooks/useVisualizerMode';
import { useVisualizerFeed } from '../../state/visualizerFeed';
import { roundRectPath } from '../../utils/canvasDraw';
import { cn } from '../../utils/cn';
import { MenuItem, Popover } from '../ui/Popover';
import { ChevronDown } from '../ui/icons';
import { VISUALIZER_MODES, type VisualizerMode } from './spectrum/modeRegistry';
import { SpectrumSignal } from './spectrum/visualizer';
import { createVisualizer, type Visualizer } from './spectrum/visualizers';

interface SpectrumVisualizerProps {
  isPlaying: boolean;
  className?: string;
  currentLang?: Language;
  /** Hides frame background, border, and mode menu (used for ambient cinema edge ribbons). */
  minimal?: boolean;
}

/**
 * The canvas reaches past the frame by this much (CSS px) so a mode's spill pass (Sparks) can throw
 * particles out of the box. Every mode still draws clipped to the frame's inner box.
 */
const SPILL_TOP = 48;
const SPILL_X = 16;
/** The frame's border width and inner corner radius (`rounded-xl` minus the border). */
const FRAME_BORDER = 1;
const FRAME_INNER_RADIUS = 11;
/**
 * A canvas is a replaced element: `left`+`right` do not stretch it (it would keep its intrinsic
 * 300×150 size), so the width and height are explicit.
 */
const CANVAS_SPILL_STYLE: React.CSSProperties = {
  top: -SPILL_TOP,
  left: -SPILL_X,
  width: `calc(100% + ${2 * SPILL_X}px)`,
  height: `calc(100% + ${SPILL_TOP}px)`,
};

export const SpectrumVisualizer: React.FC<SpectrumVisualizerProps> = ({
  isPlaying,
  className,
  currentLang = 'en',
  minimal = false,
}) => {
  useVisualizerFeed();
  const loc = getTranslations(currentLang);
  // Shared by every visualizer on screen (player, BigScreen, DSP studio): a change in one shows in all.
  const { mode, setMode, showNext } = useVisualizerMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // The mode at work, built for the current size; `null` = build it on the next frame
  const visualizerRef = useRef<Visualizer | null>(null);
  const [signal] = useState(() => new SpectrumSignal());

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width: canvasWidth, height: canvasHeight, dpr, dt }) => {
      // Modes work in the frame's inner box; the canvas around it is spill room
      const width = canvasWidth - 2 * (SPILL_X + FRAME_BORDER);
      const height = canvasHeight - SPILL_TOP - 2 * FRAME_BORDER;
      if (width <= 0 || height <= 0) return false;

      const spillTop = SPILL_TOP + FRAME_BORDER;
      const spillX = SPILL_X + FRAME_BORDER;
      visualizerRef.current ??= createVisualizer(mode, { ctx, width, height, dpr, spillTop, spillX });
      const visualizer = visualizerRef.current;
      ctx.save();
      ctx.translate(spillX, spillTop);
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, 0, 0, width, height, FRAME_INNER_RADIUS);
      ctx.clip();
      const isBusy = visualizer.draw(signal.next(isPlaying, dt));
      ctx.restore();
      visualizer.spill?.();
      ctx.restore();

      // The loop sleeps when nothing moves any more (paused + faded bands); `invalidate()` wakes it
      return isPlaying || signal.moving || isBusy;
    },
    {
      // The spectrum arrives at 60 Hz: more frames would repeat it.
      maxFps: 60,
      onResize: () => {
        visualizerRef.current = null;
      },
    },
  );

  useEffect(() => {
    visualizerRef.current = null;
    invalidate();
  }, [mode, invalidate]);

  // A playback change wakes the loop
  useEffect(() => {
    invalidate();
  }, [isPlaying, invalidate]);

  const pickMode = (next: VisualizerMode) => {
    setMode(next);
    setMenuOpen(false);
  };

  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setMenuOpen(true);
  };

  const modeNames = loc.dsp.visualizerModes;

  return (
    <div
      className={cn('relative h-22', !minimal && 'cursor-pointer', className)}
      onClick={minimal ? undefined : showNext}
      onContextMenu={minimal ? undefined : openMenu}
      title={minimal ? undefined : loc.dsp.spectrumCycleTooltip}
    >
      {!minimal && (
        <div className="absolute inset-0 inset-shadow-well rounded-xl border border-line bg-black/45" />
      )}
      {/* Larger than the frame and click-through, so particles can fly out while clicks still reach the wrapper */}
      <canvas ref={canvasRef} className="pointer-events-none absolute block transform-gpu will-change-transform" style={CANVAS_SPILL_STYLE} />
      {!minimal && (
        <div className="absolute top-1 right-1.5" onClick={(e) => e.stopPropagation()}>
          <Popover
            open={menuOpen}
            onClose={closeMenu}
            fixed
            align="end"
            role="menu"
            label={loc.dsp.visualizerMenu}
            className="max-h-80 overflow-y-auto"
            trigger={
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title={loc.dsp.visualizerMenu}
                onClick={() => setMenuOpen((open) => !open)}
                className="flex items-center gap-0.5 rounded-md border border-transparent bg-black/40 px-1.5 py-px font-mono text-2xs font-bold tracking-wider text-fg-muted uppercase opacity-70 hover:text-fg hover:opacity-100"
              >
                {modeNames[mode]}
                <ChevronDown size={10} aria-hidden="true" />
              </button>
            }
          >
            {VISUALIZER_MODES.map((m) => (
              <MenuItem key={m} selected={m === mode} onClick={() => pickMode(m)}>
                {modeNames[m]}
              </MenuItem>
            ))}
          </Popover>
        </div>
      )}
    </div>
  );
};
