import React, { useId } from 'react';
import { cn } from '../../../utils/cn';
import { ARM_LENGTH, PIVOT, STAGE_H, STAGE_W } from './vinylModel';

interface VinylTonearmProps {
  /** Clockwise rotation in degrees; 0 = parked on the rest. */
  angle: number;
  isPlaying: boolean;
}

const { x: PX, y: PY } = PIVOT;
const L = ARM_LENGTH;
/** Where the headshell joins the tube. */
const HEAD_Y = PY + L - 9;
/** Arm rest, under the tube. */
const REST_Y = PY + L * 0.62;
/** The tube bows a little to the right, like an S-shaped arm. */
const TUBE_D = `M ${PX} ${PY} C ${PX + 3.2} ${PY + L * 0.32}, ${PX + 3.2} ${PY + L * 0.62}, ${PX} ${HEAD_Y}`;

/**
 * Tonearm drawn in stage units (the viewBox matches the stage), so the angles from `vinylModel` put the
 * stylus on the right groove at any size. Metal colours are artwork and stay inline.
 */
export const VinylTonearm: React.FC<VinylTonearmProps> = ({ angle, isPlaying }) => {
  const id = useId().replace(/:/g, '');
  const tubeId = `vinyl-tube-${id}`;
  const baseId = `vinyl-base-${id}`;
  const weightId = `vinyl-weight-${id}`;

  return (
    <svg
      viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={tubeId} gradientUnits="userSpaceOnUse" x1={PX - 1.4} y1="0" x2={PX + 1.4} y2="0">
          <stop offset="0%" stopColor="#71717a" />
          <stop offset="45%" stopColor="#f4f4f5" />
          <stop offset="100%" stopColor="#52525b" />
        </linearGradient>
        <radialGradient id={baseId} cx="40%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#a1a1aa" />
          <stop offset="55%" stopColor="#3f3f46" />
          <stop offset="100%" stopColor="#18181b" />
        </radialGradient>
        <linearGradient id={weightId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#27272a" />
          <stop offset="50%" stopColor="#71717a" />
          <stop offset="100%" stopColor="#18181b" />
        </linearGradient>
      </defs>

      {/* Arm rest (cradle) */}
      <rect x={PX - 3.4} y={REST_Y} width="6.8" height="4.2" rx="1.2" fill="#18181b" stroke="#52525b" strokeWidth="0.5" />
      <rect x={PX - 1.6} y={REST_Y - 0.6} width="3.2" height="1.6" rx="0.8" fill="#3f3f46" />

      {/* Base plate and gimbal */}
      <circle cx={PX} cy={PY} r="11" fill="#0c0c0f" opacity="0.55" />
      <circle cx={PX} cy={PY} r="8.5" fill={`url(#${baseId})`} stroke="rgba(255,255,255,0.18)" strokeWidth="0.6" />

      <g
        data-testid="vinyl-tonearm"
        className={cn(
          'motion-safe:transition-transform motion-safe:duration-700 motion-safe:ease-out',
          isPlaying ? 'delay-300' : 'delay-0',
        )}
        // `view-box` spelled out so the origin is read in viewBox units in every engine (WebKitGTK included).
        style={{ transform: `rotate(${angle.toFixed(2)}deg)`, transformOrigin: `${PX}px ${PY}px`, transformBox: 'view-box' }}
      >
        {/* Shadow of the arm on the record */}
        <path d={TUBE_D} transform="translate(1.6 2.4)" fill="none" stroke="#000" strokeOpacity="0.4" strokeWidth="2.4" strokeLinecap="round" />

        {/* Counterweight */}
        <rect x={PX - 0.9} y={PY - 9} width="1.8" height="9" fill="#a1a1aa" />
        <rect x={PX - 4.6} y={PY - 17} width="9.2" height="8.5" rx="1.6" fill={`url(#${weightId})`} stroke="#52525b" strokeWidth="0.5" />

        {/* Tube */}
        <path d={TUBE_D} fill="none" stroke={`url(#${tubeId})`} strokeWidth="2.2" strokeLinecap="round" />
        <circle cx={PX} cy={PY} r="3.4" fill="#27272a" stroke="#d4d4d8" strokeWidth="0.7" />

        {/* Headshell, cartridge and stylus */}
        <g transform={`translate(${PX} ${PY + L}) rotate(-14)`}>
          <path d="M 3 -8 L 7 -10" stroke="#a1a1aa" strokeWidth="0.9" strokeLinecap="round" />
          <rect x="-3.3" y="-10.5" width="6.6" height="7.5" rx="1" fill="#18181b" stroke="#71717a" strokeWidth="0.5" />
          <rect x="-2.5" y="-4.6" width="5" height="3.8" rx="0.8" className="fill-accent-pink" />
          <circle
            r="2.6"
            className={cn('fill-accent-pink transition-opacity duration-700', isPlaying ? 'opacity-50' : 'opacity-0')}
          />
          <circle r="0.8" fill="#fafafa" />
        </g>
      </g>
    </svg>
  );
};
