import React, { useCallback, useEffect, useRef, useState } from 'react';
import { type Language, getTranslations } from '../../i18n';
import { useCanvasLoop } from '../../hooks/useCanvasLoop';
import { usePersistedState } from '../../hooks/usePersistedState';
import { livePlayback, useSpectrumConsumer } from '../../state/livePlayback';
import { GradientCache } from '../../utils/canvasDraw';
import { foldBands, splitStereo, updateBands, type BandState } from '../../utils/spectrumBands';
import { cn } from '../../utils/cn';
import { MenuItem, Popover } from '../ui/Popover';
import { ChevronDown } from '../ui/icons';
import {
  DEFAULT_VISUALIZER_MODE,
  MODE_DRAWERS,
  VISUALIZER_MODES,
  VisualizerRuntime,
  nextVisualizerMode,
  parseVisualizerMode,
  type VisualizerMode,
} from './spectrum';

interface SpectrumVisualizerProps {
  spectrum?: number[];
  isPlaying: boolean;
  className?: string;
  style?: React.CSSProperties;
  currentLang?: Language;
}

export type { VisualizerMode } from './spectrum';

const freshBands = (): BandState => ({ smoothed: [], peaks: [] });

export const SpectrumVisualizer: React.FC<SpectrumVisualizerProps> = ({
  spectrum = [],
  isPlaying,
  className,
  style,
  currentLang = 'en',
}) => {
  useSpectrumConsumer();
  const loc = getTranslations(currentLang);
  // Shared by every visualizer on screen (player, BigScreen, DSP studio): a change in one shows in all.
  const [mode, setMode] = usePersistedState<VisualizerMode>('auralune_visualizer_mode', DEFAULT_VISUALIZER_MODE, {
    parse: parseVisualizerMode,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  // Animation state kept in refs (no React renders per frame)
  const monoRef = useRef<BandState>(freshBands());
  const leftRef = useRef<BandState>(freshBands());
  const rightRef = useRef<BandState>(freshBands());
  const foldedRef = useRef<number[]>([]);
  const rawLeftRef = useRef<number[]>([]);
  const rawRightRef = useRef<number[]>([]);
  const timeRef = useRef(0);
  const [gradients] = useState(() => new GradientCache());
  const [runtime] = useState(() => new VisualizerRuntime());

  // The latest values for the drawing loop (without restarting it when props change)
  const propsRef = useRef({ spectrum, isPlaying, mode });
  useEffect(() => {
    propsRef.current = { spectrum, isPlaying, mode };
  });

  const { canvasRef, invalidate } = useCanvasLoop(
    ({ ctx, width, height, dpr, dt }) => {
      const { spectrum: spectrumProp, isPlaying: playing, mode: currentMode } = propsRef.current;

      // Spectrum straight from the store (the prop is only a fallback before the first status)
      const live = livePlayback.getSnapshot();
      const source = live.ready && live.spectrum.length > 0 ? live.spectrum : spectrumProp;
      const count = foldBands(source, foldedRef.current);
      const stereoCount = splitStereo(source, rawLeftRef.current, rawRightRef.current);
      const monoMoving = updateBands(monoRef.current, foldedRef.current, count, playing, dt);
      const leftMoving = updateBands(leftRef.current, rawLeftRef.current, stereoCount, playing, dt);
      const rightMoving = updateBands(rightRef.current, rawRightRef.current, stereoCount, playing, dt);

      // Time and history advance only during playback (after a pause the visualisation freezes and sleeps)
      if (playing) {
        timeRef.current += dt;
        runtime.feedHistory(monoRef.current.smoothed, count, dt);
      }

      const drawerBusy = MODE_DRAWERS[currentMode]({
        ctx,
        width,
        height,
        dpr,
        dt,
        bands: monoRef.current.smoothed,
        peaks: monoRef.current.peaks,
        count,
        left: leftRef.current.smoothed,
        right: rightRef.current.smoothed,
        stereoCount,
        isPlaying: playing,
        time: timeRef.current,
        gradients,
        rt: runtime,
      });

      // The loop sleeps when nothing moves any more (paused + faded bands); `invalidate()` wakes it
      return playing || monoMoving || leftMoving || rightMoving || drawerBusy === true;
    },
    {
      // The spectrum arrives at 20 Hz and the bands are smoothed per frame: 60 fps is plenty even on 144 Hz screens.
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
      className={cn('relative h-22 cursor-pointer', className)}
      style={style}
      onClick={cycleMode}
      onContextMenu={openMenu}
      title={loc.dsp.spectrumCycleTooltip}
    >
      {/* The transform and clipping live on the inner frame, so the fixed menu panel is not clipped by them */}
      <div className="absolute inset-0 inset-shadow-well transform-gpu overflow-hidden rounded-xl border border-line bg-black/45 will-change-transform">
        <canvas ref={canvasRef} className="block size-full" />
      </div>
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
    </div>
  );
};
