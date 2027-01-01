import type React from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../utils/cn';
import { Button, IconButton } from './Button';
import { X } from './icons';
import { iconSize } from './iconSize';
import { IconTile } from './IconTile';
import type { Tone } from './tones';

/*
 * Stacking scale (bare z-index numbers, see the tailwind-v4 skill):
 *   30 header · 40 dock · 50 drawer & popovers · 60 modal · 70 nested · 80 system · 90 studio ·
 *   100 tool · 110 tool dialog · 115 desktop lyrics · 120 top (palette, recap, key/BPM) ·
 *   124 drag-and-drop overlay · 125 toast · 130 volume OSD · 140 startup splash & fatal error
 * Dialogs stacked on one another never rise past 122 (`MAX_MODAL_Z`). The big-screen view
 * shares 90 with the studios, which mount after it.
 */
const backdropVariants = cva(
  'fixed inset-0 flex justify-center bg-black/75 p-5 motion-safe:animate-fade-in',
  {
    variants: {
      placement: {
        center: 'items-center',
        /** Anchored near the top, for search-style dialogs (command palette). */
        top: 'items-start pt-[12vh]',
        /** Covers the window without dimming it (first-run setup); pair with `size: 'window'`. */
        window: 'items-stretch bg-transparent p-0',
      },
      layer: {
        /** Ordinary modal. */
        modal: 'z-60',
        /** Opened on top of another modal (settings → sleep timer, playlist picker…). */
        nested: 'z-70',
        /** Onboarding and system checks. */
        system: 'z-80',
        /** Large studio workspaces (tag editor, stem studio, mixers). */
        studio: 'z-90',
        /** Tools opened over a studio (parametric EQ, AutoEQ, harmonic suggester). */
        tool: 'z-100',
        /** Dialog opened from a tool. */
        toolDialog: 'z-110',
        /** Always on top: command palette, recap, key/BPM. */
        top: 'z-120',
      },
    },
    defaultVariants: { layer: 'modal', placement: 'center' },
  },
);

const panelVariants = cva(
  'bg-modal relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-line-accent text-fg shadow-modal motion-safe:animate-modal-in',
  {
    variants: {
      size: {
        sm: 'max-w-md',
        md: 'max-w-140',
        lg: 'max-w-170',
        xl: 'max-w-205',
        '2xl': 'max-w-240',
        /** Wide tools whose height follows their content (parametric EQ). */
        '3xl': 'max-w-270',
        /** Workspaces that use the whole window (studios, editors). */
        full: 'h-[90vh] max-w-[96vw]',
        /** The whole window, showing the wallpaper; pair with `placement: 'window'`. */
        window: 'max-h-none max-w-none rounded-none border-0 bg-transparent shadow-none',
      },
    },
    defaultVariants: { size: 'md' },
  },
);

interface ModalShellProps extends VariantProps<typeof backdropVariants>, VariantProps<typeof panelVariants> {
  onClose: () => void;
  /** Id of the element that names the dialog (usually its title heading). */
  labelledBy?: string;
  /** Accessible name for a dialog without a visible title (command palette). */
  label?: string;
  /** Extra classes for the panel, e.g. a different surface or padding. */
  className?: string;
  /** Close when the backdrop itself is clicked. */
  closeOnBackdrop?: boolean;
  children: React.ReactNode;
}

/** z-index of each `layer`, mirroring the classes above. */
const LAYER_Z = { modal: 60, nested: 70, system: 80, studio: 90, tool: 100, toolDialog: 110, top: 120 } as const;
/** The drag-and-drop overlay (124), toasts (125) and everything higher always stay above dialogs. */
const MAX_MODAL_Z = 122;

/** z-index of a `Drawer` (shared with popovers). */
const DRAWER_Z = 50;

/** Open dialogs and drawers in mount order. */
const openModals: { token: symbol; z: number }[] = [];

/** The entry drawn on top: the highest z-index, the latest opened among equals. */
const topmostModal = () => openModals.reduce((top, m) => (m.z >= top.z ? m : top), openModals[0]);

/** Registers an open dialog or drawer; Escape calls `onClose` only while it is the one on top. */
function useModalStack(z: number, onClose: () => void, active = true) {
  // Read through a ref so a new `onClose` each render neither re-subscribes nor reorders the stack.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!active) return;
    const entry = { token: Symbol('modal'), z };
    openModals.push(entry);
    const onKeyDown = (e: KeyboardEvent) => {
      // Only the topmost one answers Escape, so nested dialogs close one at a time.
      if (e.key !== 'Escape' || topmostModal() !== entry) return;
      e.stopPropagation();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      openModals.splice(openModals.indexOf(entry), 1);
    };
  }, [z, active]);
}

/**
 * A dialog's `layer` is a floor: one opened while a higher dialog is showing (settings from the
 * command palette over a studio) is lifted just above it, so what is visibly on top is always the
 * dialog that Escape closes.
 */
function stackedZ(layer: keyof typeof LAYER_Z): number {
  const highestOpen = openModals.reduce((max, m) => Math.max(max, m.z), 0);
  return Math.min(MAX_MODAL_Z, Math.max(LAYER_Z[layer], highestOpen + 1));
}

/**
 * Backdrop + dialog panel shared by every modal. Escape (topmost dialog only) and a click on the
 * backdrop call `onClose`; clicks inside the panel never reach the backdrop.
 */
export function ModalShell({
  onClose,
  labelledBy,
  label,
  className,
  layer,
  placement,
  size,
  closeOnBackdrop = true,
  children,
}: ModalShellProps) {
  // Fixed at mount: the stack only changes order when dialogs open or close.
  const [z] = useState(() => stackedZ(layer ?? 'modal'));
  useModalStack(z, onClose);

  // A drag that starts inside the panel (slider, text selection) and is released over the backdrop
  // still fires `click` on the backdrop; only close when the press began on the backdrop too.
  const pressStartedOnBackdrop = useRef(false);

  return (
    <div
      className={cn(backdropVariants({ layer, placement }))}
      style={z !== LAYER_Z[layer ?? 'modal'] ? { zIndex: z } : undefined}
      onPointerDown={(e) => {
        pressStartedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const startedOnBackdrop = pressStartedOnBackdrop.current;
        pressStartedOnBackdrop.current = false;
        if (closeOnBackdrop && startedOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={label}
        className={cn(panelVariants({ size }), className)}
      >
        {children}
      </div>
    </div>
  );
}

interface DrawerProps extends Omit<React.ComponentProps<'div'>, 'role'> {
  onClose: () => void;
  /** Id of the element that names the drawer. */
  labelledBy?: string;
  /** Closed and sliding out (`usePresence`): it no longer answers Escape or takes the focus. */
  leaving?: boolean;
}

/**
 * Panel sliding in from the right edge, without a backdrop. Escape closes it unless a dialog is
 * above it; compose it with `ModalHeader`.
 */
export function Drawer({ onClose, labelledBy, leaving = false, className, ...props }: DrawerProps) {
  useModalStack(DRAWER_Z, onClose, !leaving);
  return (
    <div
      role="dialog"
      aria-labelledby={labelledBy}
      inert={leaving}
      className={cn(
        'fixed inset-y-0 right-0 z-50 flex w-105 max-w-[90vw] flex-col border-l border-line-accent bg-modal text-fg shadow-drawer',
        leaving ? 'animate-drawer-out' : 'motion-safe:animate-drawer-in',
        className,
      )}
      {...props}
    />
  );
}

interface ModalHeaderProps {
  title: React.ReactNode;
  /** Id of the title heading; pass the same value to `ModalShell`'s `labelledBy`. */
  titleId?: string;
  subtitle?: React.ReactNode;
  /** Icon shown in a tinted tile before the title. */
  icon?: React.ReactNode;
  tone?: Tone;
  /** Renders a close button when set. */
  onClose?: () => void;
  /** Accessible name of the close button (usually `loc.common.close`). */
  closeLabel?: string;
  /** Extra controls placed before the close button. */
  actions?: React.ReactNode;
}

/** Title bar of a dialog: icon tile, title, subtitle, actions and the close button. */
export function ModalHeader({
  title,
  titleId,
  subtitle,
  icon,
  tone = 'purple',
  onClose,
  closeLabel = 'Close',
  actions,
}: ModalHeaderProps) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-4">
      {icon && (
        <IconTile tone={tone} className={iconSize.pageHeader}>
          {icon}
        </IconTile>
      )}
      {/* The title keeps a readable width; wide actions (tab bars) wrap instead of squeezing it out. */}
      <div className="min-w-40 flex-1">
        <h2 id={titleId} className="line-clamp-2 text-lg leading-snug font-bold text-fg">
          {title}
        </h2>
        {subtitle && <p className="mt-0.5 text-xs text-fg-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex min-w-0 items-center justify-end gap-2">{actions}</div>}
      {onClose && (
        <IconButton label={closeLabel} onClick={onClose}>
          <X />
        </IconButton>
      )}
    </div>
  );
}

/** Scrolling content area of a dialog: it scrolls instead of squashing its panels. The right padding leaves the scrollbar its 0.375rem. */
export function ModalBody({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('flex min-h-0 flex-1 flex-col gap-4 overflow-y-scroll py-4 pr-4.5 pl-6 *:shrink-0', className)} {...props} />;
}

/** Action row at the bottom of a dialog; buttons align to the right. */
export function ModalFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-6 py-4', className)}
      {...props}
    />
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: React.ReactNode;
  message: React.ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  icon: React.ReactNode;
  tone?: Tone;
  confirmVariant?: 'primary' | 'danger';
  busy?: boolean;
}

/** Confirmation on a page. Inside a dialog use `ConfirmButton`: dialogs never open over dialogs. */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  cancelLabel,
  icon,
  tone = 'red',
  confirmVariant = 'danger',
  busy = false,
}: ConfirmDialogProps) {
  const titleId = useId();
  if (!open) return null;

  return (
    <ModalShell onClose={onClose} size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={title}
        icon={icon}
        tone={tone}
        onClose={onClose}
        closeLabel={cancelLabel}
      />
      <ModalBody>
        <p className="text-ui text-fg-secondary">{message}</p>
      </ModalBody>
      <ModalFooter>
        <Button onClick={onClose} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button variant={confirmVariant} onClick={onConfirm} busy={busy}>
          {confirmLabel}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
