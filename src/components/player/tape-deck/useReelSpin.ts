import { useEffect, useRef, type RefObject } from 'react';
import { useFrameLoop } from '../../../hooks/useFrameLoop';
import { stepSpin, type SpinState } from '../../../utils/inertialSpin';
import { tauFromFrameLerp } from '../../../utils/smoothing';

// Former reel inertia: 0.09 (spin-up) / 0.05 (braking) per 60 Hz frame => ~0.18 s / ~0.33 s
const REEL_TAU_UP = tauFromFrameLerp(0.09);
const REEL_TAU_DOWN = tauFromFrameLerp(0.05);
/** Reel animation cap: the spokes are 3-fold symmetric, so 30 fps reads as smooth and halves the work. */
const REEL_MAX_FPS = 30;
/** How fast the tape runs at 7½ IPS. */
const TAPE_VELOCITY = 280;

export interface TapeRadii {
  left: number;
  right: number;
}

interface ReelSpinOptions {
  rootRef: RefObject<HTMLDivElement | null>;
  isPlaying: boolean;
  /** 1 = 7½ IPS. */
  speed: number;
  radii: TapeRadii;
}

function turnTo({ current: element }: RefObject<HTMLDivElement | null>, { angle, speed }: SpinState): void {
  if (element && speed > 0.01) element.style.transform = `rotate(${angle.toFixed(2)}deg)`;
}

/** Turns both reels and rollers at the speed the tape needs, with inertia on start and stop. */
export function useReelSpin({ rootRef, isPlaying, speed, radii }: ReelSpinOptions) {
  // Reels and rollers sit in HTML wrappers rotated with a CSS transform (compositor-only),
  // instead of rewriting an SVG `transform` attribute (a full SVG repaint) on every frame.
  const leftSpoolRef = useRef<HTMLDivElement>(null);
  const rightSpoolRef = useRef<HTMLDivElement>(null);
  const guideRollerRef = useRef<HTMLDivElement>(null);
  const pinchRollerRef = useRef<HTMLDivElement>(null);
  const spinsRef = useRef<Record<'left' | 'right' | 'roller', SpinState>>({
    left: { angle: 0, speed: 0 },
    right: { angle: 0, speed: 0 },
    roller: { angle: 0, speed: 0 },
  });

  // Tape runs along the bottom from left to right:
  // - Both reels feed/take-up along their bottom edge moving right -> counter-clockwise (-1), ω = v / r.
  // - Both the guide roller and pinch roller sit below the tape moving right -> clockwise (+1), constant ω.
  const velocity = isPlaying ? TAPE_VELOCITY * speed : 0;
  const leftDegPerSec = (velocity / radii.left) * 36;
  const rightDegPerSec = (velocity / radii.right) * 36;
  const rollerDegPerSec = (velocity / 7) * 24;

  const { wake } = useFrameLoop(
    ({ dt }) => {
      const spins = spinsRef.current;
      const left = stepSpin(spins.left, leftDegPerSec, isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const right = stepSpin(spins.right, rightDegPerSec, isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const roller = stepSpin(spins.roller, rollerDegPerSec, isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, 1);
      spins.left = left;
      spins.right = right;
      spins.roller = roller;
      turnTo(leftSpoolRef, left);
      turnTo(rightSpoolRef, right);
      turnTo(guideRollerRef, roller);
      turnTo(pinchRollerRef, roller);
      return !(left.settled && right.settled && roller.settled);
    },
    { maxFps: REEL_MAX_FPS, target: rootRef },
  );

  useEffect(() => {
    wake();
  }, [leftDegPerSec, rightDegPerSec, rollerDegPerSec, isPlaying, wake]);

  return { leftSpoolRef, rightSpoolRef, guideRollerRef, pinchRollerRef };
}
