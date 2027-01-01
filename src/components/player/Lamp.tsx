import React from 'react';
import { cn } from '../../utils/cn';

type LampTone = 'cyan' | 'green' | 'purple' | 'amber';

const LIT_TONES: Record<LampTone, string> = {
  cyan: 'text-lit-cyan',
  green: 'text-lit-green',
  purple: 'text-lit-purple',
  amber: 'text-lit-amber',
};

interface LampProps {
  tone: LampTone;
  lit?: boolean;
  title?: string;
  /** Makes the lamp a button. */
  onClick?: () => void;
  children: React.ReactNode;
}

/** One indicator on the display: dark when off, glowing when on, a button when it can be acted on. */
export function Lamp({ tone, lit = true, title, onClick, children }: LampProps) {
  const look = cn('shrink-0 rounded-md text-xs font-semibold whitespace-nowrap tabular-nums', lit ? cn(LIT_TONES[tone], 'text-shadow-lamp') : 'text-unlit group-data-[trim~=unlit]/foot:hidden');
  if (!onClick) {
    // Off is told by brightness alone, so a screen reader hears only the lamps that are on.
    return <span title={title} aria-hidden={!lit || undefined} className={cn(look, 'py-0.5')}>{children}</span>;
  }
  return (
    <button type="button" data-stationary title={title} onClick={onClick} className={cn(look, 'bg-tint px-1.5 py-0.5 hover:bg-tint-strong')}>
      {children}
    </button>
  );
}
