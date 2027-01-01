import type React from 'react';
import { createContext, use, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { getDocumentZoom } from '../../utils/canvasDraw';
import { cn } from '../../utils/cn';
import { isComposingKey } from '../../utils/isComposingKey';
import { Check } from './icons';
import { iconSize } from './iconSize';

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

/** Closes the menu around a `MenuItem`, when that menu closes on a choice. */
const CloseOnSelectContext = createContext<(() => void) | null>(null);

const MENU_ITEM_SELECTOR = '[role^="menuitem"]:not(:disabled), [role="option"]:not(:disabled)';
const SELECTED_ITEM_SELECTOR = '[aria-checked="true"], [aria-selected="true"]';
/** Typed letters older than this start a new type-to-jump search. */
const TYPEAHEAD_RESET_MS = 500;

const menuItems = (panel: HTMLElement) => Array.from(panel.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
const focusedIndex = (items: readonly HTMLElement[]) => items.findIndex((item) => item === document.activeElement);

/** Focuses the next item whose text starts with `query`, like typing in a native select. */
function focusByPrefix(panel: HTMLElement, query: string) {
  const items = menuItems(panel);
  const current = focusedIndex(items);
  // A longer query may still match the focused item; a first letter moves on to the next one.
  const from = query.length > 1 ? Math.max(current, 0) : current + 1;
  [...items.slice(from), ...items.slice(0, from)].find((item) => item.textContent.trim().toLowerCase().startsWith(query))?.focus();
}

/** Arrow keys, Home and End move focus between the items of a menu, wrapping at the ends. */
function moveMenuFocus(panel: HTMLElement, key: string): boolean {
  const items = menuItems(panel);
  if (items.length === 0) return false;
  const current = focusedIndex(items);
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
/** Tallest a `fixed` panel gets before it scrolls. */
const FIXED_MAX_HEIGHT_PX = 320;

/** Viewport rectangle of a point or element a panel opens against. */
export type PopoverAnchor = Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>;

/** Window size in the pixels that styles use. The UI scale is a `zoom` on `<html>`, which window sizes ignore. */
function viewportSize() {
  const zoom = getDocumentZoom();
  return { width: window.innerWidth / zoom, height: window.innerHeight / zoom };
}

const scaleRect = ({ top, bottom, left, right }: PopoverAnchor, factor: number): PopoverAnchor => ({
  top: top / factor,
  bottom: bottom / factor,
  left: left / factor,
  right: right / factor,
});

/** How much larger `getBoundingClientRect` reports `el` than its styles say: the UI scale, or 1 in engines that leave zoom out. */
function rectScale(el: HTMLElement): number {
  const zoom = getDocumentZoom();
  if (zoom === 1 || el.offsetWidth === 0) return zoom;
  const ratio = el.getBoundingClientRect().width / el.offsetWidth;
  return Math.abs(ratio - zoom) <= Math.abs(ratio - 1) ? zoom : 1;
}

interface FixedPlace {
  /** The corner next to the trigger, where the entrance grows from. */
  transformOrigin: string;
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  minWidth?: number;
  maxHeight: number;
}

/**
 * Viewport coordinates of a `fixed` panel, measured from the trigger when it opens. A panel above
 * its trigger ends at `topEdge`, the lower edge of whatever covers the top of the window.
 */
function fixedPanelPosition(
  anchor: PopoverAnchor,
  align: 'start' | 'end',
  width?: number,
  maxHeightPx = FIXED_MAX_HEIGHT_PX,
  topEdge = 0,
): FixedPlace {
  const viewport = viewportSize();
  const below = viewport.height - anchor.bottom;
  // A panel taller than the default flips as soon as the other side has more of the room it wants.
  const flip = below < Math.max(FIXED_FLIP_ROOM_PX, maxHeightPx * 0.75) && anchor.top - topEdge > below;
  const vertical = flip
    ? { bottom: viewport.height - anchor.top + FIXED_GAP_PX }
    : { top: anchor.bottom + FIXED_GAP_PX };
  const horizontal = align === 'end' ? { right: viewport.width - anchor.right } : { left: anchor.left };
  const room = (flip ? anchor.top - topEdge : below) - FIXED_GAP_PX * 2;
  return {
    transformOrigin: `${flip ? 'bottom' : 'top'} ${align === 'end' ? 'right' : 'left'}`,
    ...vertical,
    ...horizontal,
    maxHeight: Math.max(0, Math.min(room, maxHeightPx)),
    ...(width !== undefined && { minWidth: width }),
  };
}

/**
 * Top of an `anchor`ed context menu of this height: below the anchor, else above it, else as low as
 * the window allows (covering the anchor beats scrolling a menu that would fit).
 */
function anchoredTop(anchor: PopoverAnchor, height: number): number {
  const { height: viewportHeight } = viewportSize();
  if (anchor.bottom + FIXED_GAP_PX + height <= viewportHeight - FIXED_GAP_PX) return anchor.bottom + FIXED_GAP_PX;
  if (anchor.top - FIXED_GAP_PX - height >= FIXED_GAP_PX) return anchor.top - FIXED_GAP_PX - height;
  return Math.max(FIXED_GAP_PX, viewportHeight - FIXED_GAP_PX - height);
}

interface PopoverProps extends VariantProps<typeof panelVariants> {
  open: boolean;
  onClose: () => void;
  /** The element that opens the popover; it stays inside the outside-click boundary. */
  trigger: React.ReactNode;
  /**
   * Role of the panel: `menu` or `listbox` for `MenuItem` lists, `dialog` for free content. `none`
   * for a panel whose trigger keeps the focus and names its own list (a combobox).
   */
  role?: 'menu' | 'listbox' | 'dialog' | 'none';
  label?: string;
  /**
   * Position the panel against the viewport instead of the trigger's box, for a trigger inside an
   * `overflow` container (table rows, cards) that would clip it. The panel opens below the trigger,
   * or above it near the bottom edge, and closes when anything scrolls. `side` is ignored.
   */
  fixed?: boolean;
  /**
   * Opens a `fixed` panel against this rectangle (e.g. the pointer) instead of the trigger; pass
   * `trigger={null}`. Escape and Tab return focus to whatever had it before the panel opened.
   */
  anchor?: PopoverAnchor;
  /** Elements outside the panel that toggle it themselves, so a press on them must not close it. */
  isOwnTrigger?: (target: Element) => boolean;
  /** Makes a `fixed` panel at least as wide as its trigger. */
  matchWidth?: boolean;
  /** Tallest a `fixed` panel gets before it scrolls (default 320). */
  maxHeightPx?: number;
  /** Closes the menu when one of its `MenuItem`s is chosen. */
  closeOnSelect?: boolean;
  /** Classes for the wrapper around the trigger (`w-full` for a trigger that stretches). */
  rootClassName?: string;
  /** Classes for the panel. */
  className?: string;
  children: React.ReactNode;
}

/**
 * Small floating panel anchored to its trigger (preset pickers, overflow menus). A click outside
 * the trigger and panel, or Escape, calls `onClose`; Escape also hands focus back to the trigger.
 * A `menu` or `listbox` focuses its selected (or first) item when it opens, moves between items
 * with the arrow keys and typed letters, and keeps those keys away from the player's hotkeys.
 */
export function Popover({
  open,
  onClose,
  trigger,
  role = 'menu',
  label,
  align,
  side,
  fixed = false,
  anchor,
  isOwnTrigger,
  matchWidth = false,
  maxHeightPx,
  closeOnSelect = false,
  rootClassName,
  className,
  children,
}: PopoverProps) {
  const isList = role === 'menu' || role === 'listbox';
  const typeahead = useRef({ query: '', at: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [fixedStyle, setFixedStyle] = useState<FixedPlace | null>(null);

  // Measure before paint so a fixed panel never flashes at the wrong place.
  useLayoutEffect(() => {
    if (!open || !fixed || !rootRef.current) {
      setFixedStyle(null);
      return;
    }
    if (anchor) {
      const point = scaleRect(anchor, getDocumentZoom());
      const { left, right } = fixedPanelPosition(point, align ?? 'start');
      setFixedStyle({ transformOrigin: 'top left', left, right, top: point.bottom + FIXED_GAP_PX, maxHeight: viewportSize().height - FIXED_GAP_PX * 2 });
      return;
    }
    const scale = rectScale(rootRef.current);
    const rect = scaleRect(rootRef.current.getBoundingClientRect(), scale);
    // The top bar covers panels of the view below it, so they stop at the edge of the view.
    const viewTop = Math.max(0, rootRef.current.closest('main')?.getBoundingClientRect().top ?? 0) / scale;
    setFixedStyle(fixedPanelPosition(rect, align ?? 'start', matchWidth ? rect.right - rect.left : undefined, maxHeightPx, viewTop));
  }, [open, fixed, anchor, align, matchWidth, maxHeightPx]);

  // An anchored menu is placed by its real height and width, known once it is in the document,
  // and clamped inside the viewport horizontally so right-edge context menus never clip off-screen.
  useLayoutEffect(() => {
    if (!fixedStyle || !panelRef.current) return;
    const { offsetWidth, offsetHeight } = panelRef.current;
    const farthest = Math.max(FIXED_GAP_PX, viewportSize().width - FIXED_GAP_PX - offsetWidth);
    const inside = (edge: number | undefined) => (edge === undefined || offsetWidth === 0 ? edge : Math.min(edge, farthest));
    const left = inside(fixedStyle.left);
    const right = inside(fixedStyle.right);
    const top = anchor ? anchoredTop(scaleRect(anchor, getDocumentZoom()), offsetHeight) : fixedStyle.top;
    const above = anchor && top !== undefined && top < scaleRect(anchor, getDocumentZoom()).top;
    const transformOrigin = above ? 'bottom left' : fixedStyle.transformOrigin;
    if (top !== fixedStyle.top || left !== fixedStyle.left || right !== fixedStyle.right) {
      setFixedStyle({ ...fixedStyle, transformOrigin, top, left, right });
    }
  }, [anchor, fixedStyle]);

  // Without a trigger of its own, an anchored panel remembers where focus came from.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const anchored = anchor !== undefined;
  useLayoutEffect(() => {
    if (!open || !anchored) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open, anchored]);

  // A fixed panel would drift away from its trigger on scroll or resize, so it closes instead.
  // Scrolling the panel's own list moves nothing, so that scroll keeps it open.
  useEffect(() => {
    if (!open || !fixed) return;
    const onScroll = (e: Event) => {
      // So does a list elsewhere that scrolls by itself (lyrics following the song): it does not move the trigger.
      if (e.target instanceof Element && !e.target.contains(rootRef.current)) return;
      onClose();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [open, fixed, onClose]);

  const focusTrigger = useCallback(() => {
    if (anchored) {
      returnFocusRef.current?.focus();
      return;
    }
    rootRef.current?.querySelector<HTMLElement>('button, [tabindex]')?.focus();
  }, [anchored]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target && (rootRef.current?.contains(target) || isOwnTrigger?.(target))) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // While an input method composes, Escape cancels the composition, not the panel.
      if (e.key !== 'Escape' || isComposingKey(e)) return;
      e.stopPropagation();
      if (panelRef.current?.contains(document.activeElement)) focusTrigger();
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    // Capture: Escape closes only this panel, not also the dialog or drawer behind it.
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose, focusTrigger, isOwnTrigger]);

  // A list takes focus on its selected (else first) item, so the arrow keys work right away.
  const panelShown = open && (!fixed || fixedStyle !== null);
  useEffect(() => {
    if (!panelShown || !isList || !panelRef.current) return;
    const items = menuItems(panelRef.current);
    (items.find((item) => item.matches(SELECTED_ITEM_SELECTOR)) ?? items.at(0))?.focus();
  }, [panelShown, isList]);

  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isList) return;
    if (e.key === 'Tab') {
      // Tabbing on continues from the trigger.
      focusTrigger();
      onClose();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (moveMenuFocus(e.currentTarget, e.key)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // The focused button handles Enter and Space itself; the global hotkeys must not see them.
    if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation();
      return;
    }
    if (e.key.length !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    const { query, at } = typeahead.current;
    const next = (e.timeStamp - at < TYPEAHEAD_RESET_MS ? query : '') + e.key.toLowerCase();
    typeahead.current = { query: next, at: e.timeStamp };
    focusByPrefix(e.currentTarget, next);
  };

  return (
    <div ref={rootRef} className={cn('relative inline-flex', rootClassName)}>
      {trigger}
      {panelShown && (
        <div
          ref={panelRef}
          role={role}
          aria-label={label}
          onKeyDown={onPanelKeyDown}
          className={cn(fixed ? cn('fixed overflow-y-auto', PANEL_BASE) : panelVariants({ align, side }), className)}
          style={fixed ? (fixedStyle ?? undefined) : undefined}
        >
          <CloseOnSelectContext value={closeOnSelect ? onClose : null}>{children}</CloseOnSelectContext>
        </div>
      )}
    </div>
  );
}

interface MenuItemProps extends Omit<React.ComponentProps<'button'>, 'role'> {
  icon?: React.ReactNode;
  /** Makes the item a radio choice: it gets `aria-checked` and a check mark when selected. */
  selected?: boolean;
  /** A destructive action (remove, clear): red text and hover. */
  danger?: boolean;
  /** A row of a `listbox`: an `option` with `aria-selected` instead of a menu item. */
  option?: boolean;
}

/** One row of a `Popover` menu. */
export function MenuItem({ icon, selected, danger, option, type = 'button', className, onClick, children, ...props }: MenuItemProps) {
  const closeMenu = use(CloseOnSelectContext);
  const isChoice = !option && selected !== undefined;
  return (
    <button
      type={type}
      role={option ? 'option' : isChoice ? 'menuitemradio' : 'menuitem'}
      aria-checked={isChoice ? selected : undefined}
      aria-selected={option ? Boolean(selected) : undefined}
      className={cn(
        'flex w-full shrink-0 items-center gap-2 rounded-lg border border-transparent bg-transparent px-3 py-2 text-left text-ui text-fg-secondary hover:bg-white/8 hover:text-fg aria-checked:bg-accent-purple/35 aria-checked:text-fg aria-selected:bg-accent-purple/35 aria-selected:text-fg',
        danger && 'text-accent-red hover:bg-accent-red/15 hover:text-accent-red',
        className,
      )}
      // Both in this one handler: closing in a capture handler would remove the item before its own click runs.
      onClick={(e) => {
        closeMenu?.();
        onClick?.(e);
      }}
      {...props}
    >
      {icon && <span className={cn('flex shrink-0', iconSize.menuItem)}>{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {selected && <Check size={14} className="shrink-0" aria-hidden="true" />}
    </button>
  );
}

/** Hairline between groups of menu items. */
export function MenuDivider() {
  return <div role="separator" className="my-1 border-t border-line" />;
}
