import React, { useEffect, useRef, type RefObject } from 'react';
import { useAmbienceDetail, useAmbienceReactive } from '../../hooks/useAmbienceMode';
import { useFrameLoop } from '../../hooks/useFrameLoop';
import { currentVisualizerFrame, useVisualizerFeed } from '../../state/visualizerFeed';
import { useWindowActivity } from '../../state/windowActivity';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import { mulberry32 } from '../../utils/seededRandom';
import type { AmbienceMode } from './ambienceModes';
import { createAmbienceScene } from './ambienceScenes';
import { CSS_PX_PER_UNIT, densityFor, resolutionFor } from './ambienceScenes/detail';
import { createDrawBudget } from './ambienceScenes/drawBudget';
import { createMusicPulse, STILL_PULSE, tempoOf } from './ambienceScenes/pulse';
import type { AmbienceStage } from './ambienceScenes/stage';

interface AnimeAmbienceFXProps {
  mode: AmbienceMode;
  opacity?: number;
  className?: string;
}

/** Ambience frame cap: slow drifting particles read as smooth at 30 fps and cost half of 60 (or a quarter of 120). */
const AMBIENCE_MAX_FPS = 30;
/** Motion constants were tuned per 60 Hz frame; `k = dt × 60` keeps the same speed at any frame rate. */
const FRAME_RATE_BASE = 60;
/** With reduced motion the scene stands still after this many steps, which spread it over the window. */
const STILL_STEPS = 240;

type MusicPulse = ReturnType<typeof createMusicPulse>;

/** Keeps the audio analysis running and lends its pulse to the scene while it is mounted. */
const MusicFeed: React.FC<{ pulseRef: RefObject<MusicPulse | null> }> = ({ pulseRef }) => {
  useVisualizerFeed();
  useEffect(() => {
    pulseRef.current = createMusicPulse();
    return () => {
      pulseRef.current = null;
    };
  }, [pulseRef]);
  return null;
};

export const AnimeAmbienceFX: React.FC<AnimeAmbienceFXProps> = ({ mode, opacity = 0.55, className }) => {
  const [detail] = useAmbienceDetail();
  const [isReactive] = useAmbienceReactive();
  const activity = useWindowActivity();
  const pulseRef = useRef<MusicPulse | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** Clears the canvas and draws the next frame (`dt` = elapsed seconds). */
  const sceneRef = useRef<((dt: number) => void) | null>(null);

  const { wake } = useFrameLoop(
    ({ dt }) => {
      const scene = sceneRef.current;
      if (!scene) return false;
      scene(dt);
      return true;
    },
    { active: mode !== 'off', maxFps: AMBIENCE_MAX_FPS, inBackground: 'freeze' },
  );

  useEffect(() => {
    if (mode === 'off') return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const stage: AmbienceStage = {
      ctx,
      width: 0,
      height: 0,
      resolution: 1,
      density: 1,
      rng: mulberry32(Math.floor(Math.random() * 2 ** 32)),
      pulse: STILL_PULSE,
    };
    /** Below 1 when drawing took too long (`createDrawBudget`). */
    let budgetFactor = 1;
    const applyDensity = () => {
      stage.density = densityFor(detail, stage.width, stage.height) * budgetFactor;
    };
    const applySize = () => {
      stage.resolution = resolutionFor(detail, window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
      stage.width = Math.max(1, window.innerWidth) / CSS_PX_PER_UNIT;
      stage.height = Math.max(1, window.innerHeight) / CSS_PX_PER_UNIT;
      canvas.width = Math.max(1, Math.round(stage.width * stage.resolution));
      canvas.height = Math.max(1, Math.round(stage.height * stage.resolution));
      ctx.setTransform(stage.resolution, 0, 0, stage.resolution, 0, 0);
      applyDensity();
    };
    applySize();

    const scene = createAmbienceScene(mode, stage);
    const drawFrame = (k: number) => {
      ctx.clearRect(0, 0, stage.width, stage.height);
      scene(k);
    };

    const still = prefersReducedMotion();
    if (still) {
      for (let step = 0; step < STILL_STEPS; step += 1) drawFrame(1);
    } else {
      const adjustDensity = createDrawBudget();
      sceneRef.current = (dt) => {
        const start = performance.now();
        stage.pulse = pulseRef.current?.(currentVisualizerFrame(), dt) ?? STILL_PULSE;
        drawFrame(dt * FRAME_RATE_BASE * tempoOf(stage.pulse));
        budgetFactor = adjustDensity(performance.now() - start, dt);
        applyDensity();
      };
      wake();
    }

    const handleResize = () => {
      applySize();
      // Resizing clears the canvas, and the loop may be resting.
      drawFrame(0);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      sceneRef.current = null;
      window.removeEventListener('resize', handleResize);
    };
  }, [mode, detail, wake]);

  if (mode === 'off') return null;

  // The picture stands still in the background and with reduced motion, so nothing has to be analysed.
  const followsMusic = isReactive && activity === 'active' && !prefersReducedMotion();
  return (
    <>
      {followsMusic && <MusicFeed pulseRef={pulseRef} />}
      <canvas
        ref={canvasRef}
        className={className ?? 'pointer-events-none fixed inset-0 z-0 size-full transition-opacity duration-ambient'}
        style={{ opacity }}
      />
    </>
  );
};
