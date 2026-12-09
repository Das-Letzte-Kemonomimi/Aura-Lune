import type React from 'react';
import type { Toast, ToastLevel } from '../../hooks/useToasts';
import { cn } from '../../utils/cn';
import { Button, IconButton } from './Button';
import { AlertTriangle, Info, X } from './icons';
import { calloutTones, textTones, type Tone } from './tones';

const LEVEL_TONES: Record<ToastLevel, Tone> = { info: 'purple', error: 'red' };

export interface ToasterProps {
  toasts: readonly Toast[];
  onDismiss: (id: number) => void;
  /** Accessible name of each dismiss button (usually `loc.common.close`). */
  closeLabel: string;
  /** Clears the bottom playback dock while it is showing. */
  aboveDock?: boolean;
  /** Other floating notices (background export progress), stacked under the toasts. */
  children?: React.ReactNode;
}

/**
 * Floating notification stack in the bottom-right corner, on the `toast` layer (z-125): above
 * every dialog and the big-screen view, below the volume OSD. Render it at the app root, outside
 * any container that has its own z-index or can be hidden.
 */
export function Toaster({ toasts, onDismiss, closeLabel, aboveDock = false, children }: ToasterProps) {
  return (
    <div
      className={cn(
        'pointer-events-none fixed right-6 z-125 flex w-96 max-w-[calc(100vw-3rem)] flex-col items-end gap-2',
        aboveDock ? 'bottom-above-dock-3.5' : 'bottom-6',
      )}
    >
      {toasts.map((toast) => {
        const tone = LEVEL_TONES[toast.level];
        const Icon = toast.level === 'error' ? AlertTriangle : Info;
        return (
          // The ink underlay keeps the translucent tint readable over whatever is behind it.
          <div
            key={toast.id}
            role={toast.level === 'error' ? 'alert' : 'status'}
            onClick={() => onDismiss(toast.id)}
            className="pointer-events-auto w-full cursor-pointer rounded-xl bg-ink shadow-panel motion-safe:animate-fade-in-scale"
          >
            <div className={cn('flex items-start gap-2.5 rounded-xl border py-2 pr-2 pl-3.5', calloutTones[tone])}>
              <Icon size={16} className={cn('mt-1.5 shrink-0', textTones[tone])} aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-2 py-1">
                <span className="text-sm break-words text-fg">{toast.text}</span>
                {toast.action && (
                  <Button
                    size="sm"
                    variant="tinted"
                    tone={tone}
                    onClick={(e) => {
                      e.stopPropagation();
                      toast.action?.onClick();
                      onDismiss(toast.id);
                    }}
                  >
                    {toast.action.label}
                  </Button>
                )}
              </div>
              <IconButton
                size="sm"
                label={closeLabel}
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(toast.id);
                }}
              >
                <X />
              </IconButton>
            </div>
          </div>
        );
      })}
      {children}
    </div>
  );
}
