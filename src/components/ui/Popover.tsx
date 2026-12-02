import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { Check } from './icons';

// `overscroll-contain`: a long, scrolling panel never hands the wheel on to the view behind it.
const PANEL_BASE =
  'z-50 flex min-w-48 flex-col gap-0.5 overscroll-contain rounded-xl border border-line-accent bg-modal p-1.5 shadow-modal motion-safe:animate-fade-in-scale';

const panelVariants = cva(`absolute ${PANEL_BASE}`, {
  variants: {
    align: { start: 'left-0', end: 'right-0' },
    side: { bottom: 'top-full mt-2', top: 'bottom-full mb-2' },
  },
  // The entrance scale grows out of the corner next to the trigger.
  compoundVariants: [
    { align: 'start', side: 'bottom', className: 'origin-top-left' },
    { align: 'end', side: 'bottom', className: 'origin-top-right' },
    { align: 'start', side: 'top', className: 'origin-bottom-left' },
    { align: 'end', side: 'top', className: 'origin-bottom-right' },
  ],
  defaultVariants: { align: 'start', side: 'bottom' },
});

const MENU_ITEM_SELECTOR = '[role^="menuitem"]:not(:disabled)';

/** Arrow keys, Home and End move focus between the items of a menu, wrapping at the ends. */
function moveMenuFocus(panel: HTMLElement, key: string): boolean {
  const items = Array.from(panel.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
  if (items.length === 0) return false;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const last = items.length - 1;
  const next =
    key === 'ArrowDown' ? (current + 1) % items.length
    : key === 'ArrowUp' ? (current <= 0 ? last : current - 1)
    : key === 'Home' ? 0
    : key === 'End' ? last
    : -1;
  if (next < 0) return false;
  items[next].focus();
  return true;
}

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
  role?: 'menu' | 'dialog';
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
 * the trigger and panel, or Escape, calls `onClose`; Escape also hands focus back to the trigger.
 * A `menu` focuses its first item when it opens and moves between items with the arrow keys.
 */
export function Popover({ open, onClose, trigger, role = 'menu', label, align, side, fixed = false, className, children }: PopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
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
  // Scrolling the panel's own list moves nothing, so that scroll keeps it open.
  useEffect(() => {
    if (!open || !fixed) return;
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      onClose();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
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
      const trigger = rootRef.current?.firstElementChild;
      const focusTarget = trigger?.matches('button, [tabindex]') ? trigger : trigger?.querySelector('button, [tabindex]');
      if (panelRef.current?.contains(document.activeElement)) (focusTarget as HTMLElement | null | undefined)?.focus();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  // A menu takes focus on its first item, so the arrow keys work right away.
  const panelShown = open && (!fixed || fixedStyle !== null);
  useEffect(() => {
    if (!panelShown || role !== 'menu' || !panelRef.current) return;
    panelRef.current.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus();
  }, [panelShown, role]);

  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (role === 'menu' && moveMenuFocus(e.currentTarget, e.key)) e.preventDefault();
  };

  return (
    <div ref={rootRef} className="relative inline-flex">
      {trigger}
      {panelShown && (
        <div
          ref={panelRef}
          role={role}
          aria-label={label}
          onKeyDown={onPanelKeyDown}
          className={cn(fixed ? cn('fixed origin-top', PANEL_BASE) : panelVariants({ align, side }), className)}
          style={fixed ? (fixedStyle ?? undefined) : undefined}
        >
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
  /** A destructive action (remove, clear): red text and hover. */
  danger?: boolean;
}

/** One row of a `Popover` menu. */
export function MenuItem({ icon, selected, danger, type = 'button', className, children, ...props }: MenuItemProps) {
  const isChoice = selected !== undefined;
  return (
    <button
      type={type}
      role={isChoice ? 'menuitemradio' : 'menuitem'}
      aria-checked={isChoice ? selected : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg border border-transparent bg-transparent px-3 py-2 text-left text-ui text-fg-secondary hover:bg-white/8 hover:text-fg aria-checked:bg-accent-pink/15 aria-checked:text-accent-pink',
        danger && 'text-accent-red hover:bg-accent-red/15 hover:text-accent-red',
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

/** Hairline between groups of menu items. */
export function MenuDivider({ className }: { className?: string }) {
  return <div role="separator" className={cn('my-1 border-t border-line', className)} />;
}
