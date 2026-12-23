import React, { useEffect, useRef } from 'react';
import { useFrameLoop } from '../../../hooks/useFrameLoop';
import { stepSpin, type SpinState } from '../../../utils/inertialSpin';
import { tauFromFrameLerp } from '../../../utils/smoothing';

// Former reel inertia: 0.09 (spin-up) / 0.05 (braking) per 60 Hz frame => ~0.18 s / ~0.33 s
const REEL_TAU_UP = tauFromFrameLerp(0.09);
const REEL_TAU_DOWN = tauFromFrameLerp(0.05);
/** Reel animation cap: the spokes are 3-fold symmetric, so 30 fps reads as smooth and halves the work. */
const REEL_MAX_FPS = 30;

interface ReelSpinOptions {
  rootRef: React.RefObject<HTMLDivElement | null>;
  isPlaying: boolean;
  tapeSpeed: '7.5' | '3.75';
  effectiveSpeed: number;
  leftTapeRadius: number;
  rightTapeRadius: number;
}

/** Turns both reels and rollers at the speed the tape needs, with inertia on start and stop. */
export function useReelSpin({
  rootRef,
  isPlaying,
  tapeSpeed,
  effectiveSpeed,
  leftTapeRadius,
  rightTapeRadius,
}: ReelSpinOptions) {
  // Reels and rollers sit in HTML wrappers rotated with a CSS transform (compositor-only),
  // instead of rewriting an SVG `transform` attribute (a full SVG repaint) on every frame.
  const leftSpoolRef = useRef<HTMLDivElement | null>(null);
  const rightSpoolRef = useRef<HTMLDivElement | null>(null);
  const guideRollerRef = useRef<HTMLDivElement | null>(null);
  const pinchRollerRef = useRef<HTMLDivElement | null>(null);

  // 7½ IPS turns twice as fast as the standard 3¾ IPS
  const speedMultiplier = tapeSpeed === '7.5' ? 1.0 : 0.5;
  const baseLinearVelocity = 280 * effectiveSpeed * speedMultiplier;

  // Tape runs along the bottom from left to right:
  // - Both reels feed/take-up along their bottom edge moving right -> counter-clockwise (-1), ω = v / r.
  // - Both the guide roller and pinch roller sit below the tape moving right -> clockwise (+1), constant ω.
  const leftTargetDegPerSec = isPlaying ? (baseLinearVelocity / leftTapeRadius) * 36 : 0;
  const rightTargetDegPerSec = isPlaying ? (baseLinearVelocity / rightTapeRadius) * 36 : 0;
  const rollerTargetDegPerSec = isPlaying ? (baseLinearVelocity / 7) * 24 : 0;
  const spinParamsRef = useRef({ leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying });
  useEffect(() => {
    spinParamsRef.current = { leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying };
  });
  const reelsRef = useRef<{ left: SpinState; right: SpinState; roller: SpinState }>({
    left: { angle: 0, speed: 0 },
    right: { angle: 0, speed: 0 },
    roller: { angle: 0, speed: 0 },
  });

  const { wake: wakeReels } = useFrameLoop(
    ({ dt }) => {
      const p = spinParamsRef.current;
      const reels = reelsRef.current;
      const left = stepSpin(reels.left, p.leftTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const right = stepSpin(reels.right, p.rightTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, -1);
      const roller = stepSpin(reels.roller, p.rollerTargetDegPerSec, p.isPlaying, dt, REEL_TAU_UP, REEL_TAU_DOWN, 1);
      reels.left = left;
      reels.right = right;
      reels.roller = roller;

      if (left.speed > 0.01 && leftSpoolRef.current) {
        leftSpoolRef.current.style.transform = `rotate(${left.angle.toFixed(2)}deg)`;
      }
      if (right.speed > 0.01 && rightSpoolRef.current) {
        rightSpoolRef.current.style.transform = `rotate(${right.angle.toFixed(2)}deg)`;
      }
      if (roller.speed > 0.01) {
        const rollerTransform = `rotate(${roller.angle.toFixed(2)}deg)`;
        if (guideRollerRef.current) guideRollerRef.current.style.transform = rollerTransform;
        if (pinchRollerRef.current) pinchRollerRef.current.style.transform = rollerTransform;
      }
      return !(left.settled && right.settled && roller.settled);
    },
    { maxFps: REEL_MAX_FPS, target: rootRef },
  );

  useEffect(() => {
    wakeReels();
  }, [leftTargetDegPerSec, rightTargetDegPerSec, rollerTargetDegPerSec, isPlaying, wakeReels]);

  return { leftSpoolRef, rightSpoolRef, guideRollerRef, pinchRollerRef };
}
