import type React from 'react';
import { Button, Chip, type Tone } from '../../../components/ui';
import { cn } from '../../../utils/cn';

/** The one quiet look of every button in the two tool rows. */
const kitClass = 'h-7 shrink-0 gap-1.5 rounded-md border-transparent bg-transparent px-2 py-0 text-xs font-medium';

interface KitButtonProps extends Omit<React.ComponentProps<'button'>, 'aria-pressed'> {
  icon?: React.ReactNode;
  /** Set for a toggle or a tool that can be on. Leave out for a plain action. */
  pressed?: boolean;
  /** Cyan for what works on the sound; purple for what is only shown or chosen. */
  tone?: Extract<Tone, 'cyan' | 'purple'>;
}

/** Small button of the sound and tools rows: quiet until its tool is on. */
export function KitButton({ icon, pressed, tone = 'cyan', className, children, ...props }: KitButtonProps) {
  if (pressed === undefined) {
    return (
      <Button variant="ghost" size="sm" className={cn(kitClass, 'text-fg-secondary hover:bg-tint hover:text-fg', className)} {...props}>
        {icon}
        {children}
      </Button>
    );
  }
  return (
    <Chip
      size="sm"
      tone={tone}
      pressed={pressed}
      className={cn(kitClass, tone === 'cyan' && 'aria-pressed:bg-accent-cyan/25 aria-pressed:text-lit-cyan', className)}
      {...props}
    >
      {icon}
      {children}
    </Chip>
  );
}

/** Buttons that belong together, set off from the group before them by a thin line. */
export function KitGroup({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('flex shrink-0 items-center gap-0.5 border-l border-line pl-2 first:border-l-0 first:pl-0', className)}
    >
      {children}
    </div>
  );
}
