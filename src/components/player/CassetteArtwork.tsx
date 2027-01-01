import React from 'react';
import { tapePathD, type CassettePalette, type CassetteTheme } from './tapeThemes';
import type { TapeRadii } from './tape-deck/useReelSpin';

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

/** A large card with equalizer bars. */
const EqualizerLabel: React.FC<{
  cassette: CassettePalette;
  eq: NonNullable<CassettePalette['eq']>;
  isPlaying: boolean;
}> = ({ cassette, eq, isPlaying }) => (
  <>
    <rect
      x="26"
      y="16"
      width="188"
      height="84"
      rx="5"
      fill={cassette.labelFill}
      fillOpacity={cassette.translucent ? 0.88 : 0.96}
    />
    <g opacity={isPlaying ? 0.95 : 0.65}>
      {eq.bars.map((color, i) => (
        <rect
          key={i}
          x={62 + i * 13}
          y={35 - EQ_BAR_HEIGHTS[i]}
          width="9"
          height={EQ_BAR_HEIGHTS[i]}
          rx="1.2"
          fill={color}
        />
      ))}
    </g>
  </>
);

/** A strip at the top to write the song on. */
const PlainLabel: React.FC<{ cassette: CassettePalette; text: string }> = ({ cassette, text }) => (
  <>
    <rect
      x="52"
      y="16"
      width="136"
      height="11"
      rx="2"
      fill={cassette.translucent ? '#ffffff' : 'rgba(255,255,255,0.08)'}
      fillOpacity={cassette.translucent ? 0.92 : 1}
    />
    <text
      x="120"
      y="24"
      textAnchor="middle"
      fill={cassette.translucent ? '#18181b' : cassette.sideText}
      fontSize="6.4"
      fontWeight="700"
      className="font-mono"
    >
      {text.length > 26 ? `${text.slice(0, 25)}…` : text}
    </text>
  </>
);

interface CassetteShellProps {
  theme: CassetteTheme;
  radii: TapeRadii;
  /** Keeps the ids of two decks apart. */
  uid: string;
  packId: string;
  isPlaying: boolean;
  labelText: string;
}

/** Everything of the cassette but its hubs: shell, label, window with the tape packs, and the head bridge. */
export const CassetteShell: React.FC<CassetteShellProps> = ({ theme, radii, uid, packId, isPlaying, labelText }) => {
  const { cassette } = theme;
  const shellId = `${uid}-shellGrad`;
  const windowId = `${uid}-cassetteWindow`;
  const packs = { left: toCassetteRadius(radii.left), right: toCassetteRadius(radii.right) };
  const belt = tapePathD(packs, BELT_REEL_INSET);
  return (
    <>
      <defs>
        <linearGradient id={shellId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={cassette.shellTop} stopOpacity={cassette.translucent ? 0.92 : 1} />
          <stop offset="100%" stopColor={cassette.shellBottom} stopOpacity={cassette.translucent ? 0.88 : 1} />
        </linearGradient>
        <clipPath id={windowId}>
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
        fill={`url(#${shellId})`}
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

      {cassette.eq ? (
        <EqualizerLabel cassette={cassette} eq={cassette.eq} isPlaying={isPlaying} />
      ) : (
        <PlainLabel cassette={cassette} text={labelText} />
      )}

      {/* Side & capacity badges */}
      <text x="34" y="30" fill={cassette.sideText} fontSize="9.5" fontWeight="800" className="font-mono">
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

      {cassette.eq ? (
        <rect x="34" y="90" width="172" height="4" rx="1" fill={cassette.eq.stripe} opacity="0.85" />
      ) : (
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

      {/* Lower cassette trapezoid head bridge */}
      <path
        d="M 42 135 L 52 106 L 188 106 L 198 135 Z"
        fill="rgba(10, 10, 18, 0.42)"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth="0.9"
      />

      {/* Tape path along the bottom, same colour as the wound pack so it reads as one ribbon */}
      <path
        d={belt}
        fill="none"
        stroke={theme.tapePath}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={belt}
        fill="none"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="0.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Visible tape circles, drawn over the belt so its ends tuck inside the packs
          (clipped cleanly inside the cassette window) */}
      <g clipPath={`url(#${windowId})`}>
        {[
          [65, packs.left],
          [175, packs.right],
        ].map(([cx, r]) => (
          <circle
            key={cx}
            cx={cx}
            cy="60"
            r={r}
            fill={`url(#${packId})`}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="0.8"
          />
        ))}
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

const COG_ANGLES = [0, 60, 120, 180, 240, 300] as const;

/** Cute 6-toothed cassette cog reel hub. */
export const CassetteCogHub: React.FC<{ cx: number; cy: number; cassette: CassettePalette }> = ({
  cx,
  cy,
  cassette,
}) => (
  <g>
    {/* Outer cute ring */}
    <circle cx={cx} cy={cy} r="15.5" fill={cassette.cogHub} stroke={cassette.cogRing} strokeWidth="2.2" />
    <circle cx={cx} cy={cy} r="12.5" fill="none" stroke={cassette.cogAccent} strokeWidth="1.2" strokeDasharray="3.5 2.5" />
    {/* Center spindle cutout */}
    <circle cx={cx} cy={cy} r="7.5" fill="#09070f" />
    {/* 6 cute inner gear teeth */}
    {COG_ANGLES.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      return (
        <line
          key={deg}
          x1={cx + Math.cos(rad) * 5.2}
          y1={cy + Math.sin(rad) * 5.2}
          x2={cx + Math.cos(rad) * 8.2}
          y2={cy + Math.sin(rad) * 8.2}
          stroke={cassette.cogHub}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      );
    })}
  </g>
);
