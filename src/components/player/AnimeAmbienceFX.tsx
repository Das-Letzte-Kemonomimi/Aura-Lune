import React, { useEffect, useRef } from 'react';
import { useFrameLoop } from '../../hooks/useFrameLoop';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import { mulberry32 } from '../../utils/seededRandom';
import type { AmbienceMode } from './ambienceModes';
import { createAmbienceScene, type AmbienceStage } from './ambienceScenes';
import { CSS_PX_PER_UNIT } from './ambienceScenes/detail';
import { createDrawBudget } from './ambienceScenes/drawBudget';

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

export const AnimeAmbienceFX: React.FC<AnimeAmbienceFXProps> = ({ mode, opacity = 0.55, className }) => {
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

    // The backing store is half the device-pixel size: one logical unit = one device pixel, so a 1× screen
    // fills a quarter of the pixels of a full-size buffer (the particles are soft anyway) and HiDPI stays at CSS resolution.
    const stage: AmbienceStage = {
      ctx,
      width: 0,
      height: 0,
      resolution: 1,
      density: 1,
      rng: mulberry32(Math.floor(Math.random() * 2 ** 32)),
      pulse: { energy: 0, beat: 0 },
    };
    const applySize = () => {
      stage.resolution = Math.min(window.devicePixelRatio || 1, 2);
      stage.width = Math.max(1, window.innerWidth) / CSS_PX_PER_UNIT;
      stage.height = Math.max(1, window.innerHeight) / CSS_PX_PER_UNIT;
      canvas.width = Math.max(1, Math.round(stage.width * stage.resolution));
      canvas.height = Math.max(1, Math.round(stage.height * stage.resolution));
      ctx.setTransform(canvas.width / stage.width, 0, 0, canvas.height / stage.height, 0, 0);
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
        drawFrame(dt * FRAME_RATE_BASE);
        stage.density = adjustDensity(performance.now() - start, dt);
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
  }, [mode, wake]);

  if (mode === 'off') return null;

  return (
    <canvas
      ref={canvasRef}
      className={className ?? 'pointer-events-none fixed inset-0 z-0 size-full transition-opacity duration-700'}
      style={{ opacity }}
    />
  );
};
