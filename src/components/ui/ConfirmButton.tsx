import type React from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, IconButton, type ButtonProps } from './Button';
import { Popover } from './Popover';

interface ConfirmButtonProps extends Omit<ButtonProps, 'onClick' | 'busy'> {
  /** What is about to happen and whether it can be undone. */
  question: React.ReactNode;
  /** Names the action ("Delete all"), never just "Yes". */
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => unknown;
  /** Makes it an icon-only button with this name; the icon is the child. */
  iconLabel?: string;
}

/**
 * Button for a destructive action inside a dialog: it asks in a small panel next to itself, because
 * a dialog never opens over another dialog. On a page use `ConfirmDialog`.
 */
export function ConfirmButton({ question, confirmLabel, cancelLabel, onConfirm, iconLabel, variant, size, disabled = false, children, ...props }: ConfirmButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isFocusDue = useRef(false);
  const questionId = useId();
  const close = useCallback(() => setOpen(false), []);
  const leave = () => {
    close();
    isFocusDue.current = true;
  };

  // The parent often disables the trigger while the action runs, and a disabled button takes no
  // focus. By the time it is enabled again the listener may have moved on, so only a lost focus returns.
  useEffect(() => {
    if (open || disabled || !isFocusDue.current) return;
    isFocusDue.current = false;
    if (document.activeElement === document.body) triggerRef.current?.focus();
  }, [open, disabled]);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      leave();
    }
  };

  const trigger = {
    ...props,
    ref: triggerRef,
    busy,
    disabled,
    children,
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    onClick: () => setOpen((prev) => !prev),
  } as const;

  return (
    <Popover
      open={open}
      onClose={busy ? noop : close}
      fixed
      align="end"
      role="dialog"
      label={confirmLabel}
      className="w-72 gap-3 p-4"
      trigger={
        iconLabel ? (
          <IconButton {...trigger} label={iconLabel} size={size === 'lg' ? 'lg' : 'sm'} />
        ) : (
          <Button {...trigger} variant={variant ?? 'danger'} size={size} />
        )
      }
    >
      <p id={questionId} className="text-ui text-fg">
        {question}
      </p>
      <div className="flex justify-end gap-2">
        <Button size="sm" autoFocus aria-describedby={questionId} onClick={leave}>
          {cancelLabel}
        </Button>
        <Button size="sm" variant="danger" busy={busy} disabled={disabled && !busy} onClick={() => void confirm()}>
          {confirmLabel}
        </Button>
      </div>
    </Popover>
  );
}

const noop = () => {};
