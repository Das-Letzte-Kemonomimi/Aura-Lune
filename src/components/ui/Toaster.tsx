import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Toast, ToastLevel } from '../../hooks/useToasts';
import { usePresenceList } from '../../hooks/usePresence';
import { cn } from '../../utils/cn';
import { Button, IconButton } from './Button';
import { AlertTriangle, Info, X } from './icons';
import { calloutTones, textTones, type Tone } from './tones';

const LEVEL_TONES: Record<ToastLevel, Tone> = { info: 'purple', error: 'red' };

/** How far a message peeks out above the one in front of it, and the gap in the opened pile. */
const PEEK_PX = 8;
const GAP_PX = 8;

interface ToasterProps {
  toasts: readonly Toast[];
  onDismiss: (id: number) => void;
  /** Called with `true` while the pile is open, so its messages do not run out under the reader. */
  onHold: (held: boolean) => void;
  /** Accessible name of each dismiss button (usually `loc.common.close`). */
  closeLabel: string;
  /** Clears the bottom playback dock while it is showing. */
  aboveDock?: boolean;
  /** Other floating notices (background export progress), stacked under the toasts. */
  children?: React.ReactNode;
}

/**
 * Floating notifications in the bottom-right corner, on the `toast` layer (z-125): above every
 * dialog and the big-screen view, below the volume OSD. Render it at the app root, outside any
 * container that has its own z-index or can be hidden.
 *
 * Several messages lie in a pile with the newest in front; it opens under the pointer or the
 * keyboard focus.
 */
export function Toaster({ toasts, onDismiss, onHold, closeLabel, aboveDock = false, children }: ToasterProps) {
  const pileRef = useRef<HTMLDivElement>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isEmpty = toasts.length === 0;
  const isOpen = (isHovered || isFocused) && !isEmpty;
  const shown = usePresenceList(toasts, (toast) => toast.id);

  // Every message stands at the bottom edge and is moved up by what lies in front of it.
  useLayoutEffect(() => {
    const pile = pileRef.current;
    if (!pile) return;
    const messages = [...pile.children].filter((el) => el instanceof HTMLElement);
    const front = messages.findLast((el) => !el.inert)?.offsetHeight ?? 0;
    let depth = 0;
    let top = 0;
    for (const message of messages.toReversed()) {
      message.style.translate = `0 ${isOpen ? -top : -depth * PEEK_PX}px`;
      message.style.scale = isOpen ? '1' : `${1 - depth * 0.04}`;
      // A message behind is cut to the front one, so a long text does not stick out above it.
      message.style.maxHeight = isOpen || depth === 0 ? '' : `${front}px`;
      if (message.inert) continue;
      depth += 1;
      top += message.offsetHeight + GAP_PX;
    }
    pile.style.height = `${isOpen ? Math.max(0, top - GAP_PX) : front}px`;
  });

  useEffect(() => onHold(isOpen), [isOpen, onHold]);
  // A message that goes can take the pointer or the focus with it, and no event says so.
  useEffect(() => {
    if (toasts.length === 0) setIsHovered(false);
    if (!pileRef.current?.querySelector(':scope > :not([inert]) :focus')) setIsFocused(false);
  }, [toasts.length]);

  return (
    <div
      className={cn(
        'pointer-events-none fixed right-6 z-125 flex w-96 max-w-[calc(100vw-3rem)] flex-col items-end gap-2',
        aboveDock ? 'bottom-above-dock-3.5' : 'bottom-6',
      )}
    >
      <div
        ref={pileRef}
        className="pointer-events-auto relative w-full empty:hidden"
        onPointerEnter={() => setIsHovered(true)}
        onPointerLeave={() => setIsHovered(false)}
        onFocus={() => setIsFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setIsFocused(false);
        }}
      >
        {shown.map(({ key, item, leaving }) => (
          <div
            key={key}
            inert={leaving}
            className="absolute inset-x-0 bottom-0 origin-bottom overflow-hidden rounded-xl shadow-panel motion-safe:transition-[translate,scale] motion-safe:duration-base"
          >
            <ToastMessage toast={item} leaving={leaving} closeLabel={closeLabel} onDismiss={() => onDismiss(item.id)} />
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}

interface ToastMessageProps {
  toast: Toast;
  leaving: boolean;
  closeLabel: string;
  onDismiss: () => void;
}

function ToastMessage({ toast, leaving, closeLabel, onDismiss }: ToastMessageProps) {
  const { action } = toast;
  const tone = LEVEL_TONES[toast.level];
  const Icon = toast.level === 'error' ? AlertTriangle : Info;
  return (
    // The ink underlay keeps the translucent tint readable over whatever is behind it.
    <div
      role={toast.level === 'error' ? 'alert' : 'status'}
      onClick={onDismiss}
      className={cn('cursor-pointer rounded-xl bg-ink', leaving ? 'motion-safe:animate-fade-out' : 'motion-safe:animate-fade-in-scale')}
    >
      <div className={cn('flex items-start gap-2.5 rounded-xl border py-2 pr-2 pl-3.5', calloutTones[tone])}>
        <Icon size={16} className={cn('mt-1.5 shrink-0', textTones[tone])} aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2 py-1">
          <span className="text-sm break-words text-fg">{toast.text}</span>
          {action && (
            <Button
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                action.onClick();
                onDismiss();
              }}
            >
              {action.label}
            </Button>
          )}
        </div>
        <IconButton
          size="sm"
          label={closeLabel}
          onClick={(e) => {
            e.stopPropagation();
            onDismiss();
          }}
        >
          <X />
        </IconButton>
      </div>
    </div>
  );
}
