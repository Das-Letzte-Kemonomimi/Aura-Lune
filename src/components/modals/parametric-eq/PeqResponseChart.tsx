import React, { useMemo, useState } from 'react';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import {
  PEQ_BAND_COLORS,
  freqToNormX,
  gainToNormY,
  generateFrequencyResponseCurve,
  normXToFreq,
  normYToGain,
  type ParametricBandDto,
  type ParametricEqStateDto,
} from '../../../utils/parametricEqMath';
import { AlertTriangle, Check } from '../../ui/icons';

/** Chart grid lines: frequencies (Hz) and gains (dB). */
const FREQ_GRID_LINES = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const GAIN_GRID_LINES = [12, 6, 0, -6, -12, -18, -24];

const CURVE_POINTS = 160;
/** The chart's own units. It spans 20 Hz to 20 kHz and -24 to +12 dB. */
const WIDTH = 1000;
const HEIGHT = 360;
const xOf = (freq: number) => freqToNormX(freq) * WIDTH;
const yOf = (gainDb: number) => gainToNormY(gainDb) * HEIGHT;

interface PeqResponseChartProps {
  loc: Translations;
  state: ParametricEqStateDto;
  selectedBandId: string | null;
  onSelectBand: (id: string) => void;
  onDragBand: (id: string, patch: Pick<ParametricBandDto, 'freq' | 'gain_db'>) => void;
  onDragEnd: () => void;
}

/** The response curve, with a node to drag for every band. */
export const PeqResponseChart: React.FC<PeqResponseChartProps> = ({
  loc,
  state,
  selectedBandId,
  onSelectBand,
  onDragBand,
  onDragEnd,
}) => {
  const [draggingBandId, setDraggingBandId] = useState<string | null>(null);

  const curve = useMemo(() => {
    const points = generateFrequencyResponseCurve(state.bands, state.preamp_db, state.enabled, CURVE_POINTS);
    return `M ${points.map(({ freq, db }) => `${xOf(freq).toFixed(1)},${yOf(db).toFixed(1)}`).join(' L ')}`;
  }, [state]);

  const handlePointerDown = (bandId: string, e: React.PointerEvent<SVGGElement>) => {
    e.stopPropagation();
    setDraggingBandId(bandId);
    onSelectBand(bandId);
    try {
      e.currentTarget.ownerSVGElement?.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture may throw if the pointer is already released or synthetic.
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingBandId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    onDragBand(draggingBandId, {
      freq: Math.round(normXToFreq((e.clientX - rect.left) / rect.width)),
      gain_db: Math.round(normYToGain((e.clientY - rect.top) / rect.height) * 10) / 10,
    });
  };

  const endDrag = () => {
    setDraggingBandId(null);
    onDragEnd();
  };

  return (
    <div className="relative h-60 overflow-hidden border-b border-line bg-modal">
      {/* Activity state indicator (Bypass vs active) */}
      <div
        className={cn(
          'pointer-events-none absolute top-2.5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-3xl border px-3 py-1 text-xs font-bold shadow-lift shadow-black/35 backdrop-blur-xs',
          state.enabled ? 'border-accent-green/35 bg-accent-green/15 text-accent-green' : 'border-accent-amber/35 bg-accent-amber/15 text-accent-amber',
        )}
      >
        {state.enabled ? (
          <>
            <Check size={12} />
            {loc.parametricEq.peqActiveMsg}
          </>
        ) : (
          <>
            <AlertTriangle size={12} />
            {loc.parametricEq.peqBypassMsg}
          </>
        )}
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className={cn('block size-full', draggingBandId ? 'cursor-grabbing' : 'cursor-default')}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <defs>
          <linearGradient id="peqAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.35" />
            <stop offset="60%" stopColor="#a855f7" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#ec4899" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Vertical grid (logarithmic frequencies) */}
        {FREQ_GRID_LINES.map((freq) => {
          const x = xOf(freq);
          return (
            <g key={`freq-${freq}`}>
              <line
                x1={x}
                y1={0}
                x2={x}
                y2={HEIGHT}
                stroke="rgba(255, 255, 255, 0.06)"
                strokeWidth="1"
                strokeDasharray={freq === 1000 ? 'none' : '2,3'}
              />
              <text
                x={x + 3}
                y={352}
                fill="rgba(255, 255, 255, 0.35)"
                fontSize="11"
                fontFamily="monospace"
              >
                {freq >= 1000 ? `${freq / 1000}k` : `${freq}`}
              </text>
            </g>
          );
        })}

        {/* Horizontal grid (gain in dB: -24 dB to +12 dB) */}
        {GAIN_GRID_LINES.map((db) => {
          const y = yOf(db);
          const isZero = db === 0;
          return (
            <g key={`gain-${db}`}>
              <line
                x1={0}
                y1={y}
                x2={WIDTH}
                y2={y}
                stroke={isZero ? 'rgba(255, 255, 255, 0.28)' : 'rgba(255, 255, 255, 0.06)'}
                strokeWidth={isZero ? '1.5' : '1'}
                strokeDasharray={isZero ? 'none' : '3,3'}
              />
              <text
                x={8}
                y={y - 3}
                fill={isZero ? 'rgba(255, 255, 255, 0.7)' : 'rgba(255, 255, 255, 0.3)'}
                fontSize="10"
                fontFamily="monospace"
              >
                {db > 0 ? `+${db} dB` : `${db} dB`}
              </text>
            </g>
          );
        })}

        {/* Fill below the curve */}
        <path d={`${curve} L ${WIDTH},${yOf(0)} L 0,${yOf(0)} Z`} fill="url(#peqAreaGrad)" />

        {/* Main frequency response curve */}
        <path
          d={curve}
          fill="none"
          stroke={state.enabled ? '#38bdf8' : 'rgba(255, 255, 255, 0.4)'}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ filter: state.enabled ? 'drop-shadow(0 0 6px rgba(56, 189, 248, 0.6))' : 'none' }}
        />

        {/* Band nodes (interactive drag points) */}
        {state.bands.map((band, idx) => {
          const cx = xOf(band.freq);
          const cy = yOf(band.gain_db);
          const color = PEQ_BAND_COLORS[idx % PEQ_BAND_COLORS.length];
          const isSelected = band.id === selectedBandId;

          return (
            <g key={band.id} className="cursor-pointer" onPointerDown={(e) => handlePointerDown(band.id, e)}>
              {/* Q factor range as a halo */}
              {isSelected && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={24}
                  fill={color}
                  fillOpacity="0.12"
                  stroke={color}
                  strokeWidth="1"
                  strokeDasharray="3,3"
                />
              )}
              {/* Outer ring */}
              <circle
                cx={cx}
                cy={cy}
                r={isSelected ? 10 : 8}
                fill="#101420"
                stroke={band.enabled ? color : 'rgba(255, 255, 255, 0.3)'}
                strokeWidth={isSelected ? 3 : 2}
                className="motion-safe:transition-[r] motion-safe:duration-150"
                style={{ filter: `drop-shadow(0 0 4px ${color})` }}
              />
              {/* Band number label */}
              <text
                x={cx}
                y={cy + 3.5}
                textAnchor="middle"
                fill="#fff"
                fontSize="9"
                fontWeight="800"
                pointerEvents="none"
              >
                {idx + 1}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
);
};
