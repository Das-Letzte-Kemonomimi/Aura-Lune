import React from 'react';
import { tapePathD, type CassettePalette, type TapeVisualTheme } from './tapeThemes';

interface CassetteStaticLayerProps {
  theme: TapeVisualTheme;
  cassette: CassettePalette;
  leftTapeRadius: number;
  rightTapeRadius: number;
  packGradId: string;
  shellGradId: string;
  clipId: string;
  isPlaying: boolean;
  labelText?: string;
}

const EQ_BAR_HEIGHTS = [10, 14, 18, 12, 16, 19, 13, 17, 11] as const;

// The reel-deck radii run 15.5 → 36. A cassette window is only 52 units tall (y 34..86), so past
// r ≈ 33 the belt's tangent point on the pack falls below the window and the clipped pack no
// longer touches the belt. Compress the range so the tangent stays inside the window.
const DECK_MIN_RADIUS = 15.5;
const DECK_MAX_RADIUS = 36;
const CASSETTE_MAX_RADIUS = 30;
/** Fraction of the reel radius the belt's end is pulled toward the hub, so the cap hides in the pack. */
const BELT_REEL_INSET = 0.15;

function toCassetteRadius(deckRadius: number): number {
  const t = (deckRadius - DECK_MIN_RADIUS) / (DECK_MAX_RADIUS - DECK_MIN_RADIUS);
  return DECK_MIN_RADIUS + Math.min(1, Math.max(0, t)) * (CASSETTE_MAX_RADIUS - DECK_MIN_RADIUS);
}

/** Static cassette shell, window, tape circles, label markings, and lower head bridge. */
export const CassetteStaticLayer: React.FC<CassetteStaticLayerProps> = ({
  theme,
  cassette,
  leftTapeRadius: deckLeftRadius,
  rightTapeRadius: deckRightRadius,
  packGradId,
  shellGradId,
  clipId,
  isPlaying,
  labelText,
}) => {
  const leftTapeRadius = toCassetteRadius(deckLeftRadius);
  const rightTapeRadius = toCassetteRadius(deckRightRadius);
  return (
  <>
    <defs>
      <linearGradient id={shellGradId} x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor={cassette.shellTop} stopOpacity={cassette.translucent ? 0.92 : 1} />
        <stop offset="100%" stopColor={cassette.shellBottom} stopOpacity={cassette.translucent ? 0.88 : 1} />
      </linearGradient>
      <clipPath id={clipId}>
        <rect x="30" y="34" width="180" height="52" rx="10" />
      </clipPath>
    </defs>

    {/* Cassette outer shell */}
    <rect
      x="16"
      y="10"
      width="208"
      height="125"
      rx="9"
      fill={`url(#${shellGradId})`}
      stroke={cassette.shellStroke}
      strokeWidth="1.2"
    />

    {/* Corner screws */}
    {[
      [23, 17],
      [217, 17],
      [23, 128],
      [217, 128],
    ].map(([sx, sy], idx) => (
      <g key={idx}>
        <circle cx={sx} cy={sy} r="2.2" fill="rgba(255,255,255,0.28)" />
        <line x1={sx - 1.2} y1={sy - 1.2} x2={sx + 1.2} y2={sy + 1.2} stroke="rgba(0,0,0,0.4)" strokeWidth="0.6" />
      </g>
    ))}

    {/* Inner label card for Sky C90 & Mint 90 */}
    {cassette.eqBars && (
      <rect
        x="26"
        y="16"
        width="188"
        height="84"
        rx="5"
        fill={cassette.labelFill}
        fillOpacity={cassette.translucent ? 0.88 : 0.96}
      />
    )}

    {/* Decorative retro EQ bars */}
    {cassette.eqBars && (
      <g opacity={isPlaying ? 0.95 : 0.65}>
        {cassette.eqBars.map((barColor, i) => {
          const h = EQ_BAR_HEIGHTS[i % EQ_BAR_HEIGHTS.length];
          const x = 62 + i * 13;
          return (
            <rect
              key={i}
              x={x}
              y={35 - h}
              width="9"
              height={h}
              rx="1.2"
              fill={barColor}
            />
          );
        })}
      </g>
    )}

    {/* Top label strip for Pink / Noir */}
    {!cassette.eqBars && (
      <rect
        x="52"
        y="16"
        width="136"
        height="11"
        rx="2"
        fill={cassette.translucent ? '#ffffff' : 'rgba(255,255,255,0.08)'}
        fillOpacity={cassette.translucent ? 0.92 : 1}
      />
    )}
    {!cassette.eqBars && labelText && (
      <text
        x="120"
        y="24"
        textAnchor="middle"
        fill={cassette.translucent ? '#18181b' : cassette.sideText}
        fontSize="6.4"
        fontWeight="700"
        className="font-mono"
      >
        {labelText.length > 26 ? `${labelText.slice(0, 25)}…` : labelText}
      </text>
    )}

    {/* Side & capacity badges */}
    <text
      x="34"
      y="30"
      fill={cassette.sideText}
      fontSize="9.5"
      fontWeight="800"
      className="font-mono"
    >
      {cassette.sideLabel}
    </text>
    <text
      x="206"
      y="30"
      textAnchor="end"
      fill={cassette.sideText}
      fontSize="9.5"
      fontWeight="800"
      className="font-mono"
    >
      {cassette.capacityLabel}
    </text>

    {/* Cute clear cassette window framing the tape circles */}
    <rect
      x="30"
      y="34"
      width="180"
      height="52"
      rx="10"
      fill={cassette.windowFill}
      fillOpacity={cassette.translucent ? 0.35 : 0.92}
      stroke="rgba(0,0,0,0.28)"
      strokeWidth="1"
    />

    {/* Bottom label stripe (e.g., Noir Gold yellow bar or Mint orange stripes) */}
    {!cassette.eqBars && cassette.labelFill && (
      <rect
        x="42"
        y="91"
        width="156"
        height="10"
        rx="2"
        fill={cassette.labelFill}
        fillOpacity={cassette.translucent ? 0.9 : 1}
      />
    )}
    {cassette.eqBars && cassette.labelStripe && (
      <rect x="34" y="90" width="172" height="4" rx="1" fill={cassette.labelStripe} opacity="0.85" />
    )}

    {/* Lower cassette trapezoid head bridge */}
    <path
      d="M 42 135 L 52 106 L 188 106 L 198 135 Z"
      fill="rgba(10, 10, 18, 0.42)"
      stroke="rgba(255,255,255,0.16)"
      strokeWidth="0.9"
    />

    {/* Tape path along the bottom, same colour as the wound pack so it reads as one ribbon */}
    <path
      d={tapePathD(leftTapeRadius, rightTapeRadius, BELT_REEL_INSET)}
      fill="none"
      stroke={theme.tapePath}
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d={tapePathD(leftTapeRadius, rightTapeRadius, BELT_REEL_INSET)}
      fill="none"
      stroke="rgba(255,255,255,0.22)"
      strokeWidth="0.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* Visible tape circles, drawn over the belt so its ends tuck inside the packs
        (clipped cleanly inside the cassette window) */}
    <g clipPath={`url(#${clipId})`}>
      <circle
        cx="65"
        cy="60"
        r={leftTapeRadius}
        fill={`url(#${packGradId})`}
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.8"
      />
      <circle
        cx="175"
        cy="60"
        r={rightTapeRadius}
        fill={`url(#${packGradId})`}
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.8"
      />
      {/* Cute center tape-meter tick marks */}
      <g stroke={cassette.meterTick} strokeWidth="0.8" strokeLinecap="round">
        {[106, 111, 116, 120, 124, 129, 134].map((tx, idx) => (
          <line key={tx} x1={tx} y1={idx === 3 ? 52 : 55} x2={tx} y2={idx === 3 ? 68 : 65} />
        ))}
      </g>
    </g>

    {/* Alignment holes in the lower bridge */}
    <circle cx="102" cy="126" r="2.6" fill="#f8fafc" opacity="0.85" />
    <circle cx="138" cy="126" r="2.6" fill="#f8fafc" opacity="0.85" />

    {/* Playback head & capstan */}
    <rect x="113" y="110" width="14" height="10" rx="1.5" fill="#0f172a" stroke="#cbd5e1" strokeWidth="0.8" />
    <line
      x1="120"
      y1="110"
      x2="120"
      y2="120"
      stroke={theme.accentColor}
      strokeWidth="1.5"
      strokeOpacity={isPlaying ? 1 : 0.4}
    />
    <circle cx="147" cy="113" r="2.6" fill="#e2e8f0" />
  </>
  );
};

interface CassetteCogHubProps {
  cx: number;
  cy: number;
  cassette: CassettePalette;
}

const COG_ANGLES = [0, 60, 120, 180, 240, 300] as const;

/** Cute 6-toothed cassette cog reel hub. */
export const CassetteCogHub: React.FC<CassetteCogHubProps> = ({ cx, cy, cassette }) => (
  <g>
    {/* Outer cute ring */}
    <circle cx={cx} cy={cy} r="15.5" fill={cassette.cogHub} stroke={cassette.cogRing} strokeWidth="2.2" />
    <circle cx={cx} cy={cy} r="12.5" fill="none" stroke={cassette.cogAccent} strokeWidth="1.2" strokeDasharray="3.5 2.5" />
    {/* Center spindle cutout */}
    <circle cx={cx} cy={cy} r="7.5" fill="#09070f" />
    {/* 6 cute inner gear teeth */}
    {COG_ANGLES.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const x1 = cx + Math.cos(rad) * 5.2;
      const y1 = cy + Math.sin(rad) * 5.2;
      const x2 = cx + Math.cos(rad) * 8.2;
      const y2 = cy + Math.sin(rad) * 8.2;
      return (
        <line
          key={deg}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={cassette.cogHub}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      );
    })}
  </g>
);
