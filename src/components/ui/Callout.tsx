import type React from 'react';
import { cn } from '../../utils/cn';
import { iconSize } from './iconSize';
import { calloutTones, textTones, type Tone } from './tones';

/** A tone, or `danger` (the same as `red`) for errors. */
type CalloutTone = Tone | 'danger';

interface CalloutProps extends Omit<React.ComponentProps<'div'>, 'title'> {
  tone?: CalloutTone;
  /** Icon shown before the content, in the tone's accent colour. */
  icon?: React.ReactNode;
  /** Short heading above the text. */
  title?: string;
}

/**
 * Tinted info/status box ("timer active", "end of track", warnings, errors). Body text is
 * `text-ui text-fg`; a `danger` box is announced as an alert when it appears.
 */
export function Callout({ tone = 'purple', icon, title, className, children, ...props }: CalloutProps) {
  const resolved: Tone = tone === 'danger' ? 'red' : tone;
  const content = (
    <>
      {title && <div className="mb-1 font-semibold">{title}</div>}
      {children}
    </>
  );
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={cn(
        'rounded-xl border px-4 py-3 text-ui text-fg',
        calloutTones[resolved],
        icon && 'flex items-start gap-3',
        className,
      )}
      {...props}
    >
      {icon && <span className={cn('mt-0.5 flex shrink-0', iconSize.menuItem, textTones[resolved])}>{icon}</span>}
      {icon ? <div className="min-w-0 flex-1">{content}</div> : content}
    </div>
  );
}
