import React, { useMemo, useRef } from 'react';
import { cn } from '../../utils/cn';
import type { Interlude } from './lyricsTiming';
import { useSungFill, type FillTiming } from './useSungFill';

const DOTS = [0, 1, 2];

const FillingDots: React.FC<{ interlude: Interlude; timing: FillTiming }> = ({ interlude, timing }) => {
  const rootRef = useRef<HTMLSpanElement>(null);
  const pieces = useMemo(() => {
    const third = (interlude.endMs - interlude.startMs) / DOTS.length;
    return DOTS.map((i) => ({ startMs: interlude.startMs + i * third, endMs: interlude.startMs + (i + 1) * third }));
  }, [interlude]);
  useSungFill(rootRef, pieces, timing);
  return (
    <span ref={rootRef} className="contents">
      {DOTS.map((i) => (
        <span key={i} data-piece className="size-[0.4em] rounded-full bg-sung" />
      ))}
    </span>
  );
};

/** A long pause between lines: three dots that fill while it lasts. */
export const InterludeDots: React.FC<{ interlude: Interlude; active: boolean; timing: FillTiming }> = ({
  interlude,
  active,
  timing,
}) => (
  <span
    aria-hidden
    data-interlude={active ? 'active' : 'idle'}
    className={cn('flex h-[1em] items-center justify-center gap-[0.4em] transition-opacity duration-slow', !active && 'opacity-30')}
  >
    {active ? (
      <FillingDots interlude={interlude} timing={timing} />
    ) : (
      DOTS.map((i) => <span key={i} className="size-[0.4em] rounded-full bg-fg-muted" />)
    )}
  </span>
);
