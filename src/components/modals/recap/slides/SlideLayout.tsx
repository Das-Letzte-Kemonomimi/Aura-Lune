import React from 'react';
import { cn } from '../../../../utils/cn';
import { Kinetic, Reveal } from '../stage/Kinetic';

export interface SlideLayoutProps {
  /** A small line above the headline ("You listened for"). */
  lead?: string;
  className?: string;
  children: React.ReactNode;
}

/** The common frame of a slide: centred poster layout with a spaced-out lead line. */
export function SlideLayout({ lead, className, children }: SlideLayoutProps) {
  return (
    <div className={cn('flex w-full max-w-3xl flex-col items-center gap-5 text-center text-white', className)}>
      {lead && (
        <Reveal>
          <p className="text-md font-bold tracking-[0.3em] text-white/90 uppercase">{lead}</p>
        </Reveal>
      )}
      {children}
    </div>
  );
}

/** A huge headline whose words rise in one by one. */
export function Headline({ text, offset = 1, className }: { text: string; offset?: number; className?: string }) {
  return (
    <Kinetic
      text={text}
      offset={offset}
      className={cn('text-6xl leading-[1.05] font-black tracking-tight text-shadow-deep', className)}
    />
  );
}

/** A big figure with its unit underneath, as on a poster. */
export function BigNumber({ value, unit, step = 1 }: { value: string; unit?: string; step?: number }) {
  return (
    <Reveal step={step} effect="pop" className="flex flex-col items-center">
      <span className="text-9xl leading-none font-black tracking-tighter tabular-nums text-shadow-deep">{value}</span>
      {unit && <span className="mt-1 text-2xl font-extrabold text-white/85">{unit}</span>}
    </Reveal>
  );
}

/** A label with a value, for the grids of facts. */
export function Fact({ label, value, step = 0 }: { label: string; value: React.ReactNode; step?: number }) {
  return (
    <Reveal step={step} effect="pop" className="flex min-w-0 flex-col gap-1 rounded-2xl bg-black/30 px-4 py-3.5 text-left backdrop-blur-sm">
      <span className="truncate text-sm font-bold tracking-wider text-white/85 uppercase">{label}</span>
      <span className="text-2xl font-black wrap-break-word text-white">{value}</span>
    </Reveal>
  );
}

/** A small pill, for the change against the previous period and similar asides. */
export function Pill({ children, step = 0 }: { children: React.ReactNode; step?: number }) {
  return (
    <Reveal step={step} effect="pop">
      <p className="rounded-full bg-white px-4 py-1.5 text-md font-extrabold text-ink">{children}</p>
    </Reveal>
  );
}
