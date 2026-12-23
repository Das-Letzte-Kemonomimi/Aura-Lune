import React from 'react';
import { tapePathD, type TapeVisualTheme } from '../tapeThemes';

interface OpenReelPlateProps {
  theme: TapeVisualTheme;
  isPlaying: boolean;
  leftTapeRadius: number;
  rightTapeRadius: number;
  packGradId: string;
  chassisGradId: string;
}

/** The parts of the open-reel deck that do not turn. */
export const OpenReelPlate: React.FC<OpenReelPlateProps> = ({
  theme,
  isPlaying,
  leftTapeRadius,
  rightTapeRadius,
  packGradId,
  chassisGradId,
}) => (
  <>
    {/* Outer deck plate with corner screws */}
    <rect
      x="10"
      y="6"
      width="220"
      height="133"
      rx="10"
      fill={`url(#${chassisGradId})`}
      stroke="rgba(255,255,255,0.08)"
      strokeWidth="1"
    />
    {[
      [17, 13],
      [223, 13],
      [17, 132],
      [223, 132],
    ].map(([sx, sy], idx) => (
      <circle key={idx} cx={sx} cy={sy} r="1.8" fill="rgba(255,255,255,0.14)" />
    ))}

    {/* Recessed upper reel well */}
    <rect
      x="16"
      y="12"
      width="208"
      height="96"
      rx="8"
      fill="rgba(5, 4, 12, 0.72)"
      stroke="rgba(255,255,255,0.05)"
      strokeWidth="0.8"
    />

    {/* Narrow center bridge between reels (x=113..127, clear of both 40-radius reels) */}
    <rect
      x="113"
      y="26"
      width="14"
      height="68"
      rx="3"
      fill="rgba(255,255,255,0.03)"
      stroke={theme.badgeBorder}
      strokeOpacity="0.45"
      strokeWidth="0.7"
    />
    <line
      x1="120"
      y1="34"
      x2="120"
      y2="86"
      stroke={theme.accentColor}
      strokeWidth="1.5"
      strokeOpacity={isPlaying ? 0.85 : 0.25}
      strokeLinecap="round"
    />
    <circle
      cx="120"
      cy="60"
      r="3"
      fill={isPlaying ? theme.accentColor : '#334155'}
    />

    {/* Tape path joining the reels, guide roller, head block, and pinch/capstan */}
    <path
      d={tapePathD(leftTapeRadius, rightTapeRadius)}
      fill="none"
      stroke={theme.tapePath}
      strokeWidth="2.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* Left & right tape packs */}
    <circle
      cx="65"
      cy="60"
      r={leftTapeRadius}
      fill={`url(#${packGradId})`}
      stroke={theme.badgeBorder}
      strokeOpacity="0.65"
      strokeWidth="0.8"
    />
    <circle
      cx="175"
      cy="60"
      r={rightTapeRadius}
      fill={`url(#${packGradId})`}
      stroke={theme.badgeBorder}
      strokeOpacity="0.65"
      strokeWidth="0.8"
    />

    {/* Lower transport / head shield */}
    <rect
      x="105"
      y="108"
      width="30"
      height="18"
      rx="3"
      fill="#151926"
      stroke="#64748b"
      strokeWidth="1"
    />
    <rect x="114" y="111" width="12" height="12" rx="1.5" fill="#0b0f19" stroke="#94a3b8" strokeWidth="0.8" />
    <line
      x1="120"
      y1="111"
      x2="120"
      y2="123"
      stroke={theme.accentColor}
      strokeWidth="1.6"
      strokeOpacity={isPlaying ? 1 : 0.4}
    />

    {/* Capstan shaft (above the tape) */}
    <circle cx="147" cy="113" r="3" fill="#e2e8f0" stroke="#475569" strokeWidth="0.8" />
    <circle cx="147" cy="113" r="1" fill="#0f172a" />
  </>
);

interface OpenReelHubProps {
  /** Horizontal centre of the reel in the deck's viewBox. */
  cx: number;
  spoolGradId: string;
  hubColor: string;
}

/** One open reel with its three spokes, drawn around (cx, 60). */
export const OpenReelHub: React.FC<OpenReelHubProps> = ({ cx, spoolGradId, hubColor }) => (
  <>
    <circle cx={cx} cy="60" r="40" fill="none" stroke={`url(#${spoolGradId})`} strokeWidth="2" />
    <circle cx={cx} cy="60" r="37" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.5" />
    <path d={`M ${cx} 46 L ${cx - 4} 24 L ${cx + 4} 24 Z`} fill={`url(#${spoolGradId})`} />
    <path d={`M ${cx - 12} 67 L ${cx - 33} 76 L ${cx - 29} 82 Z`} fill={`url(#${spoolGradId})`} />
    <path d={`M ${cx + 12} 67 L ${cx + 33} 76 L ${cx + 29} 82 Z`} fill={`url(#${spoolGradId})`} />
    <circle cx={cx} cy="60" r="14" fill={hubColor} stroke={`url(#${spoolGradId})`} strokeWidth="1.6" />
    <circle cx={cx} cy="60" r="4.5" fill="#09070f" stroke="rgba(255,255,255,0.25)" strokeWidth="0.8" />
  </>
);
