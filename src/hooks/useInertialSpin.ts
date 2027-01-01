import { useEffect, useRef, type RefObject } from 'react';
import { stepSpin } from '../utils/inertialSpin';
import { useFrameLoop } from './useFrameLoop';

/** Each step recomposites the whole window, so a 144 Hz screen must not set the pace. */
const SPIN_MAX_FPS = 60;

export interface InertialSpinOptions {
  /** Target angular speed (degrees/s); 0 when stopped. */
  targetDegPerSec: number;
  playing: boolean;
  /** Spin-up time constant (s). */
  tauUp: number;
  /** Spin-down time constant (s). */
  tauDown: number;
  /** 1 = clockwise, -1 = counter-clockwise. */
  direction?: 1 | -1;
  /** Applies the angle (e.g. `style.transform` / `setAttribute('transform')`); called only while the element rotates. */
  apply: (angleDeg: number, speedDegPerSec: number) => void;
  /** Element whose invisibility pauses the loop. */
  target?: RefObject<Element | null>;
}

/**
 * Inertial rotation (platter, reel): the loop runs only while the element rotates or spins up, and sleeps after
 * a full stop. Changing the parameters (tempo, playback) does NOT restart the loop; it only wakes it.
 */
export function useInertialSpin({
  targetDegPerSec,
  playing,
  tauUp,
  tauDown,
  direction = 1,
  apply,
  target,
}: InertialSpinOptions): void {
  const spinRef = useRef({ angle: 0, speed: 0 });

  const { wake } = useFrameLoop(
    ({ dt }) => {
      const step = stepSpin(spinRef.current, targetDegPerSec, playing, dt, tauUp, tauDown, direction);
      spinRef.current = step;
      if (step.speed > 0.01) apply(step.angle, step.speed);
      return !step.settled;
    },
    { maxFps: SPIN_MAX_FPS, target },
  );

  useEffect(() => {
    wake();
  }, [targetDegPerSec, playing, wake]);
}
