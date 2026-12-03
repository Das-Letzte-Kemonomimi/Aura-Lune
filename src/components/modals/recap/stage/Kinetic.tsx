import React from 'react';
import { cn } from '../../../../utils/cn';
import { cssVars } from '../../../../utils/cssVars';

export interface KineticProps {
  text: string;
  /** Delay (in stagger steps) before the first word. */
  offset?: number;
  className?: string;
  as?: 'h2' | 'p' | 'span';
}

/**
 * Big text whose words rise in one after another. Screen readers hear the whole text once: the
 * animated words are hidden from them.
 */
export function Kinetic({ text, offset = 0, className, as: Tag = 'h2' }: KineticProps) {
  const words = text.split(/\s+/).filter(Boolean);
  return (
    <Tag className={cn('wrap-break-word', className)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, i) => (
          <React.Fragment key={`${word}-${i}`}>
            <span className="inline-block motion-safe:animate-recap-rise" style={cssVars({ '--i': offset + i })}>
              {word}
            </span>
            {i < words.length - 1 && ' '}
          </React.Fragment>
        ))}
      </span>
    </Tag>
  );
}

/** A block that enters at stagger step `step` with the given entrance. */
export function Reveal({
  step = 0,
  effect = 'rise',
  className,
  children,
}: {
  step?: number;
  effect?: 'rise' | 'pop' | 'slide';
  className?: string;
  children: React.ReactNode;
}) {
  const animation = {
    rise: 'motion-safe:animate-recap-rise',
    pop: 'motion-safe:animate-recap-pop',
    slide: 'motion-safe:animate-recap-slide-in',
  }[effect];
  return (
    <div className={cn(animation, className)} style={cssVars({ '--i': step })}>
      {children}
    </div>
  );
}
