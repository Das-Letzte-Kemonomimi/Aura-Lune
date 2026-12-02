import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { Check } from './icons';

const PANEL_BASE =
  'z-50 flex min-w-48 flex-col gap-0.5 rounded-xl border border-line-accent bg-modal p-1.5 shadow-modal motion-safe:animate-fade-in-scale';

const panelVariants = cva(`absolute ${PANEL_BASE}`, {
  variants: {
    align: { start: 'left-0', end: 'right-0' },
    side: { bottom: 'top-full mt-2', top: 'bottom-full mb-2' },
  },
  defaultVariants: { align: 'start', side: 'bottom' },
});

/** Gap between the trigger and a `fixed` panel, and the room a panel needs before it flips up. */
const FIXED_GAP_PX = 8;
const FIXED_FLIP_ROOM_PX = 240;

/** Viewport coordinates of a `fixed` panel, measured from the trigger when it opens. */
function fixedPanelPosition(anchor: DOMRect, align: 'start' | 'end'): React.CSSProperties {
  const below = window.innerHeight - anchor.bottom;
  const vertical =
    below < FIXED_FLIP_ROOM_PX && anchor.top > below
      ? { bottom: window.innerHeight - anchor.top + FIXED_GAP_PX }
      : { top: anchor.bottom + FIXED_GAP_PX };
  const horizontal = align === 'end' ? { right: window.innerWidth - anchor.right } : { left: anchor.left };
  return { ...vertical, ...horizontal };
}

export interface PopoverProps extends VariantProps<typeof panelVariants> {
  open: boolean;
  onClose: () => void;
  /** The element that opens the popover; it stays inside the outside-click boundary. */
  trigger: React.ReactNode;
  /** Role of the panel: `menu` for `MenuItem` lists, `dialog` for free content. */
  role?: 'menu' | 'dialog' | 'listbox';
  label?: string;
  /**
   * Position the panel against the viewport instead of the trigger's box, for a trigger inside an
   * `overflow` container (table rows, cards) that would clip it. The panel opens below the trigger,
   * or above it near the bottom edge, and closes when anything scrolls. `side` is ignored.
   */
  fixed?: boolean;
  /** Classes for the panel. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Small floating panel anchored to its trigger (preset pickers, overflow menus). A click outside
 * the trigger and panel, or Escape, calls `onClose`.
 */
export function Popover({ open, onClose, trigger, role = 'menu', label, align, side, fixed = false, className, children }: PopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [fixedStyle, setFixedStyle] = useState<React.CSSProperties | null>(null);

  // Measure before paint so a fixed panel never flashes at the wrong place.
  useLayoutEffect(() => {
    if (!open || !fixed || !rootRef.current) {
      setFixedStyle(null);
      return;
    }
    setFixedStyle(fixedPanelPosition(rootRef.current.getBoundingClientRect(), align ?? 'start'));
  }, [open, fixed, align]);

  // A fixed panel would drift away from its trigger on scroll or resize, so it closes instead.
  useEffect(() => {
    if (!open || !fixed) return;
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [open, fixed, onClose]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  return (
    <div ref={rootRef} className="relative inline-flex">
      {trigger}
      {open && !fixed && (
        <div role={role} aria-label={label} className={cn(panelVariants({ align, side }), className)}>
          {children}
        </div>
      )}
      {open && fixed && fixedStyle && (
        <div role={role} aria-label={label} className={cn('fixed', PANEL_BASE, className)} style={fixedStyle}>
          {children}
        </div>
      )}
    </div>
  );
}

export interface MenuItemProps extends Omit<React.ComponentProps<'button'>, 'role'> {
  icon?: React.ReactNode;
  /** Makes the item a radio choice: it gets `aria-checked` and a check mark when selected. */
  selected?: boolean;
}

/** One row of a `Popover` menu. */
export function MenuItem({ icon, selected, type = 'button', className, children, ...props }: MenuItemProps) {
  const isChoice = selected !== undefined;
  return (
    <button
      type={type}
      role={isChoice ? 'menuitemradio' : 'menuitem'}
      aria-checked={isChoice ? selected : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg border border-transparent bg-transparent px-3 py-2 text-left text-ui text-fg-secondary hover:bg-white/8 hover:text-fg aria-checked:bg-accent-pink/15 aria-checked:text-accent-pink',
        className,
      )}
      {...props}
    >
      {icon && <span className="flex shrink-0">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {selected && <Check size={14} className="shrink-0" aria-hidden="true" />}
    </button>
  );
}
