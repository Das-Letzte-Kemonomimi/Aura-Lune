import React, { useId } from 'react';
import type { TapeVisualTheme } from '../tapeThemes';
import { OpenReelHub, OpenReelPlate } from './OpenReelArtwork';
import type { useReelSpin } from './useReelSpin';

const VIEWBOX_W = 240;
const VIEWBOX_H = 145;

/** Rotation centre of an element inside the 240×145 SVG viewBox, as a CSS `transform-origin`. */
const viewBoxOrigin = (x: number, y: number) => `${(x / VIEWBOX_W) * 100}% ${(y / VIEWBOX_H) * 100}%`;

const LazyCassetteStaticLayer = React.lazy(() =>
  import('../CassetteArtwork').then((m) => ({ default: m.CassetteStaticLayer }))
);

const LazyCassetteCogHub = React.lazy(() =>
  import('../CassetteArtwork').then((m) => ({ default: m.CassetteCogHub }))
);

interface TapeDeckTransportProps {
  theme: TapeVisualTheme;
  isPlaying: boolean;
  leftTapeRadius: number;
  rightTapeRadius: number;
  labelText?: string;
  reels: ReturnType<typeof useReelSpin>;
}

/** Reels, rollers and head of the deck. Only the artwork of the active theme is rendered. */
export const TapeDeckTransport: React.FC<TapeDeckTransportProps> = ({
  theme,
  isPlaying,
  leftTapeRadius,
  rightTapeRadius,
  labelText,
  reels,
}) => {
  const isCassette = theme.kind === 'cassette' && theme.cassette !== undefined;
  const uid = useId().replace(/:/g, '');
  const packGradId = `${uid}-tapePackGrad`;
  const spoolGradId = `${uid}-metalSpool`;
  const chassisGradId = `${uid}-chassisGrad`;
  const shellGradId = `${uid}-shellGrad`;
  const clipId = `${uid}-cassetteWindow`;

  return (
    <div className="relative aspect-[240/145] w-full">
      <svg
        viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
        className="absolute inset-0 size-full overflow-visible"
      >
        <defs>
          {/* Brushed chassis plate */}
          <linearGradient id={chassisGradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="rgba(30, 27, 50, 0.9)" />
            <stop offset="100%" stopColor="rgba(12, 10, 22, 0.95)" />
          </linearGradient>

          {/* Dynamic magnetic tape gradient */}
          <radialGradient id={packGradId} cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor={theme.tapePackStart} />
            <stop offset="85%" stopColor={theme.tapePackMid} />
            <stop offset="100%" stopColor={theme.tapePackEnd} />
          </radialGradient>

          {/* Dynamic NAB reel gradient */}
          <linearGradient id={spoolGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={theme.spoolStart} />
            <stop offset="50%" stopColor={theme.spoolMid} />
            <stop offset="100%" stopColor={theme.spoolEnd} />
          </linearGradient>
        </defs>

        {isCassette && theme.cassette ? (
          <React.Suspense fallback={null}>
            <LazyCassetteStaticLayer
              theme={theme}
              cassette={theme.cassette}
              leftTapeRadius={leftTapeRadius}
              rightTapeRadius={rightTapeRadius}
              packGradId={packGradId}
              shellGradId={shellGradId}
              clipId={clipId}
              isPlaying={isPlaying}
              labelText={labelText}
            />
          </React.Suspense>
        ) : (
          <OpenReelPlate
            theme={theme}
            isPlaying={isPlaying}
            leftTapeRadius={leftTapeRadius}
            rightTapeRadius={rightTapeRadius}
            packGradId={packGradId}
            chassisGradId={chassisGradId}
          />
        )}
      </svg>

      {/* Left Reel / Cog Hub (counter-clockwise) */}
      <div
        ref={reels.leftSpoolRef}
        className="pointer-events-none absolute inset-0 will-change-transform"
        style={{ transformOrigin: viewBoxOrigin(65, 60) }}
      >
        <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
          {isCassette && theme.cassette ? (
            <React.Suspense fallback={null}>
              <LazyCassetteCogHub cx={65} cy={60} cassette={theme.cassette} />
            </React.Suspense>
          ) : (
            <OpenReelHub cx={65} spoolGradId={spoolGradId} hubColor={theme.spoolHub} />
          )}
        </svg>
      </div>

      {/* Right Reel / Cog Hub (counter-clockwise) */}
      <div
        ref={reels.rightSpoolRef}
        className="pointer-events-none absolute inset-0 will-change-transform"
        style={{ transformOrigin: viewBoxOrigin(175, 60) }}
      >
        <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
          {isCassette && theme.cassette ? (
            <React.Suspense fallback={null}>
              <LazyCassetteCogHub cx={175} cy={60} cassette={theme.cassette} />
            </React.Suspense>
          ) : (
            <OpenReelHub cx={175} spoolGradId={spoolGradId} hubColor={theme.spoolHub} />
          )}
        </svg>
      </div>

      {/* Left Guide Roller (clockwise, below left-to-right tape) */}
      <div
        ref={reels.guideRollerRef}
        className="pointer-events-none absolute inset-0 will-change-transform"
        style={{ transformOrigin: viewBoxOrigin(84, 122) }}
      >
        <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
          <circle cx="84" cy="122" r="5" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
          <line x1="84" y1="117.8" x2="84" y2="126.2" stroke="#cbd5e1" strokeWidth="0.8" strokeOpacity="0.6" />
          <circle cx="84" cy="122" r="1.8" fill="#0f172a" />
        </svg>
      </div>

      {/* Right Pinch Roller (clockwise, below left-to-right tape) */}
      <div
        ref={reels.pinchRollerRef}
        className="pointer-events-none absolute inset-0 will-change-transform"
        style={{ transformOrigin: viewBoxOrigin(156, 122) }}
      >
        <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
          <circle cx="156" cy="122" r="5.2" fill="#18181b" stroke="#64748b" strokeWidth="1.2" />
          <line x1="156" y1="117.5" x2="156" y2="126.5" stroke="#94a3b8" strokeWidth="0.9" strokeOpacity="0.65" />
          <circle cx="156" cy="122" r="1.8" fill="#cbd5e1" />
        </svg>
      </div>
    </div>
  );
};
