import React from 'react';
import { cn } from '../../../../utils/cn';
import { textTones, type Tone } from '../../../ui/tones';

export interface SlideLayoutProps {
  /** A small line above the headline ("You listened for"). */
  lead?: string;
  tone?: Tone;
  className?: string;
  children: React.ReactNode;
}

/** The common frame of a slide: centred, a lead line and an entrance that respects reduced motion. */
export function SlideLayout({ lead, tone = 'pink', className, children }: SlideLayoutProps) {
  return (
    <div className={cn('flex w-full flex-col items-center gap-4 text-center motion-safe:animate-fade-in-scale', className)}>
      {lead && <p className={cn('label-caps text-sm', textTones[tone])}>{lead}</p>}
      {children}
    </div>
  );
}

/** A glowing headline. */
export const Headline = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <h2 className={cn('text-4xl leading-tight font-extrabold text-fg text-shadow-glow wrap-break-word', className)}>
    {children}
  </h2>
);

/** A label with a value, for the grids of facts. */
export function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-white/6 px-3.5 py-3 text-left">
      <span className="truncate text-xs font-semibold text-fg-muted">{label}</span>
      <span className="text-lg font-extrabold text-fg wrap-break-word">{value}</span>
    </div>
  );
}
