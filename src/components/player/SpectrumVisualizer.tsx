import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type Language, getTranslations } from '../../i18n';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { useVisualizerMode } from '../../hooks/useVisualizerMode';
import { currentVisualizerFrame, useVisualizerFeed } from '../../state/visualizerFeed';
import { GradientCache, roundRectPath } from '../../utils/canvasDraw';
import { BAND_COUNT, foldBands, updateBands, type BandState } from '../../utils/spectrumBands';
import { cn } from '../../utils/cn';
import { MenuItem, Popover } from '../ui/Popover';
import { ChevronDown } from '../ui/icons';
import {
  MODE_DRAWERS,
  SPILL_DRAWERS,
  VISUALIZER_MODES,
  VisualizerRuntime,
  nextVisualizerMode,
  type VisualizerMode,
} from './spectrum';

interface SpectrumVisualizerProps {
  isPlaying: boolean;
  className?: string;
  style?: React.CSSProperties;
  currentLang?: Language;
  /** Hides frame background, border, and mode menu (used for ambient cinema edge ribbons). */
  minimal?: boolean;
}

export type { VisualizerMode } from './spectrum';

const freshBands = (): BandState => ({ smoothed: [], peaks: [] });

/**
 * The canvas reaches past the frame by this much (CSS px) so a mode's spill pass (Sparks) can throw
 * particles out of the box. Every mode still draws clipped to the frame's inner box.
 */
export const SPILL_TOP = 48;
export const SPILL_X = 16;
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
  style,
  currentLang = 'en',
  minimal = false,
}) => {
  useVisualizerFeed();
  const loc = getTranslations(currentLang);
  // Shared by every visualizer on screen (player, BigScreen, DSP studio): a change in one shows in all.
  const { mode, setMode } = useVisualizerMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // Animation state kept in refs (no React renders per frame)
  const monoRef = useRef<BandState>(freshBands());
  const leftRef = useRef<BandState>(freshBands());
  const rightRef = useRef<BandState>(freshBands());
  const foldedRef = useRef<number[]>([]);
  const timeRef = useRef(0);
  const [gradients] = useState(() => new GradientCache());
  const [runtime] = useState(() => new VisualizerRuntime());

  // The latest values for the drawing loop (without restarting it when props change)
  const propsRef = useRef({ isPlaying, mode });
  useEffect(() => {
    propsRef.current = { isPlaying, mode };
  });

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width: canvasWidth, height: canvasHeight, dpr, dt }) => {
      const { isPlaying: playing, mode: currentMode } = propsRef.current;
      // Drawers work in the frame's inner box; the canvas around it is spill room
      const width = canvasWidth - 2 * (SPILL_X + FRAME_BORDER);
      const height = canvasHeight - SPILL_TOP - 2 * FRAME_BORDER;
      if (width <= 0 || height <= 0) return false;

      const live = currentVisualizerFrame();
      foldBands(live.left, live.right, foldedRef.current);
      const monoMoving = updateBands(monoRef.current, foldedRef.current, BAND_COUNT, playing, dt);
      const leftMoving = updateBands(leftRef.current, live.left, BAND_COUNT, playing, dt);
      const rightMoving = updateBands(rightRef.current, live.right, BAND_COUNT, playing, dt);

      // Time and history advance only during playback (after a pause the visualisation freezes and sleeps)
      if (playing) {
        timeRef.current += dt;
        runtime.feedHistory(monoRef.current.smoothed, BAND_COUNT, dt);
      }

      const frame = {
        ctx,
        width,
        height,
        dpr,
        dt,
        bands: monoRef.current.smoothed,
        peaks: monoRef.current.peaks,
        count: BAND_COUNT,
        left: leftRef.current.smoothed,
        right: rightRef.current.smoothed,
        stereoCount: BAND_COUNT,
        peakLevels: live.peak,
        loudness: live.loudness,
        scope: live.scope,
        isPlaying: playing,
        time: timeRef.current,
        gradients,
        rt: runtime,
        spillTop: SPILL_TOP + FRAME_BORDER,
        spillX: SPILL_X + FRAME_BORDER,
      };
      ctx.save();
      ctx.translate(SPILL_X + FRAME_BORDER, SPILL_TOP + FRAME_BORDER);
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, 0, 0, width, height, FRAME_INNER_RADIUS);
      ctx.clip();
      let drawerBusy = MODE_DRAWERS[currentMode](frame);
      ctx.restore();
      // The spill pass is unclipped: it may paint above and beside the frame
      const spill = SPILL_DRAWERS[currentMode];
      if (spill && spill(frame) === true) drawerBusy = true;
      ctx.restore();

      // The loop sleeps when nothing moves any more (paused + faded bands); `invalidate()` wakes it
      return playing || monoMoving || leftMoving || rightMoving || drawerBusy === true;
    },
    {
      // The spectrum arrives at 60 Hz: more frames would repeat it.
      maxFps: 60,
      pixelRatio: 'device',
      onResize: () => {
        gradients.clear();
        runtime.reset();
      },
    },
  );

  // A mode change starts the new drawer from a clean slate
  useEffect(() => {
    runtime.reset();
    invalidate();
  }, [mode, runtime, invalidate]);

  // A playback change wakes the loop
  useEffect(() => {
    invalidate();
  }, [isPlaying, invalidate]);

  const cycleMode = () => {
    setMode(nextVisualizerMode(mode));
  };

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
      style={style}
      onClick={minimal ? undefined : cycleMode}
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
