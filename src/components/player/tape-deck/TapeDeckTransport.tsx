import React, { useId } from 'react';
import { CassetteCogHub, CassetteShell } from '../CassetteArtwork';
import type { TapeVisualTheme } from '../tapeThemes';
import { OpenReelHub, OpenReelPlate } from './OpenReelArtwork';
import type { TapeRadii, useReelSpin } from './useReelSpin';

const VIEWBOX_W = 240;
const VIEWBOX_H = 145;

/** A layer of the deck that turns around (x, y) of the viewBox. */
const TurningPart: React.FC<{
  turnRef: React.Ref<HTMLDivElement>;
  x: number;
  y: number;
  children: React.ReactNode;
}> = ({ turnRef, x, y, children }) => (
  <div
    ref={turnRef}
    className="pointer-events-none absolute inset-0 will-change-transform"
    style={{ transformOrigin: `${(x / VIEWBOX_W) * 100}% ${(y / VIEWBOX_H) * 100}%` }}
  >
    <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="size-full overflow-visible">
      {children}
    </svg>
  </div>
);

interface TapeDeckTransportProps {
  theme: TapeVisualTheme;
  isPlaying: boolean;
  radii: TapeRadii;
  labelText: string;
  reels: ReturnType<typeof useReelSpin>;
}

/** Reels, rollers and head of the deck. */
export const TapeDeckTransport: React.FC<TapeDeckTransportProps> = ({ theme, isPlaying, radii, labelText, reels }) => {
  const uid = useId().replace(/:/g, '');
  const packId = `${uid}-tapePackGrad`;
  const spoolId = `${uid}-metalSpool`;
  const hub = (cx: number) =>
    theme.kind === 'cassette' ? (
      <CassetteCogHub cx={cx} cy={60} cassette={theme.cassette} />
    ) : (
      <OpenReelHub cx={cx} spoolId={spoolId} hubColor={theme.spoolHub} />
    );

  return (
    <div className="relative aspect-[240/145] w-full">
      <svg viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`} className="absolute inset-0 size-full overflow-visible">
        <defs>
          <radialGradient id={packId} cx="50%" cy="50%" r="50%">
            <stop offset="55%" stopColor={theme.tapePackStart} />
            <stop offset="85%" stopColor={theme.tapePackMid} />
            <stop offset="100%" stopColor={theme.tapePackEnd} />
          </radialGradient>
        </defs>

        {theme.kind === 'cassette' ? (
          <CassetteShell
            theme={theme}
            radii={radii}
            uid={uid}
            packId={packId}
            isPlaying={isPlaying}
            labelText={labelText}
          />
        ) : (
          <OpenReelPlate
            theme={theme}
            radii={radii}
            uid={uid}
            packId={packId}
            spoolId={spoolId}
            isPlaying={isPlaying}
          />
        )}
      </svg>

      <TurningPart turnRef={reels.leftSpoolRef} x={65} y={60}>
        {hub(65)}
      </TurningPart>
      <TurningPart turnRef={reels.rightSpoolRef} x={175} y={60}>
        {hub(175)}
      </TurningPart>

      <TurningPart turnRef={reels.guideRollerRef} x={84} y={122}>
        <circle cx="84" cy="122" r="5" fill="#334155" stroke="#94a3b8" strokeWidth="1" />
        <line x1="84" y1="117.8" x2="84" y2="126.2" stroke="#cbd5e1" strokeWidth="0.8" strokeOpacity="0.6" />
        <circle cx="84" cy="122" r="1.8" fill="#0f172a" />
      </TurningPart>
      <TurningPart turnRef={reels.pinchRollerRef} x={156} y={122}>
        <circle cx="156" cy="122" r="5.2" fill="#18181b" stroke="#64748b" strokeWidth="1.2" />
        <line x1="156" y1="117.5" x2="156" y2="126.5" stroke="#94a3b8" strokeWidth="0.9" strokeOpacity="0.65" />
        <circle cx="156" cy="122" r="1.8" fill="#cbd5e1" />
      </TurningPart>
    </div>
  );
};
