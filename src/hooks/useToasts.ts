import { useCallback, useEffect, useRef } from 'react';
import { toastsStore } from '../state/volatileStores';

export type ToastLevel = 'info' | 'error';

/** A button on a toast that fixes the problem (e.g. "Open External tools"). */
export interface ToastAction {
  label: string;
  onClick: () => void;
  /** How long the toast stays, instead of the default for a message with a button. */
  durationMs?: number;
}

export interface Toast {
  id: number;
  level: ToastLevel;
  text: string;
  action?: ToastAction;
}

interface Expiry {
  durationMs: number;
  timer?: ReturnType<typeof setTimeout>;
}

export type ShowMessage = (text: string, isError?: boolean, action?: ToastAction) => void;

export interface UseToastsOptions {
  /** Whether to show info messages (errors only by default). */
  showInfo?: boolean;
  /** Maximum number of messages visible at once. */
  maxVisible?: number;
  durationMs?: Partial<Record<ToastLevel, number>>;
}

const DEFAULT_DURATION: Record<ToastLevel, number> = { info: 2500, error: 5000 };
const ACTION_MIN_DURATION_MS = 8000;

/**
 * In-app notification queue, shown from `toastsStore`. Each message has its own timer (cleared on
 * unmount), new messages do not overwrite earlier ones, and identical text is not duplicated
 * (a repeat keeps the action of the message it replaces).
 * `showMessage` has a stable reference, so it is safe in effect dependencies.
 */
export function useToasts({ showInfo = false, maxVisible = 3, durationMs }: UseToastsOptions = {}) {
  const expiries = useRef(new Map<number, Expiry>());
  const held = useRef(false);
  const nextId = useRef(1);
  const config = useRef({ showInfo, maxVisible, durationMs });
  useEffect(() => {
    config.current = { showInfo, maxVisible, durationMs };
  });

  const forget = useCallback((id: number) => {
    clearTimeout(expiries.current.get(id)?.timer);
    expiries.current.delete(id);
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      forget(id);
      toastsStore.set((list) => list.filter((t) => t.id !== id));
    },
    [forget],
  );

  const startTimers = useCallback(() => {
    for (const [id, expiry] of expiries.current) expiry.timer ??= setTimeout(() => dismiss(id), expiry.durationMs);
  }, [dismiss]);

  /** Keeps every message while the listener is reading them; they get their full time again afterwards. */
  const hold = useCallback(
    (on: boolean) => {
      held.current = on;
      if (!on) {
        startTimers();
        return;
      }
      for (const expiry of expiries.current.values()) {
        clearTimeout(expiry.timer);
        expiry.timer = undefined;
      }
    },
    [startTimers],
  );

  const showMessage = useCallback(
    (text: string, isError = false, action?: ToastAction) => {
      const level: ToastLevel = isError ? 'error' : 'info';
      const { showInfo: info, maxVisible: max, durationMs: durations } = config.current;
      // A message with a button is something to act on (Undo, "Open External tools"): never hidden.
      if (level === 'info' && !info && !action) return;
      const id = nextId.current++;
      const list = toastsStore.get();
      const duplicate = list.find((t) => t.text === text && t.level === level);
      const withoutDuplicate = list.filter((t) => t !== duplicate);
      if (duplicate) forget(duplicate.id);
      const next = [...withoutDuplicate, { id, level, text, action: action ?? duplicate?.action }];
      for (const t of next.slice(0, Math.max(0, next.length - max))) forget(t.id);
      toastsStore.set(next.slice(-max));
      const baseDuration = durations?.[level] ?? DEFAULT_DURATION[level];
      // A toast with a button stays long enough to reach it.
      const expiry: Expiry = {
        durationMs: action ? (action.durationMs ?? Math.max(baseDuration, ACTION_MIN_DURATION_MS)) : baseDuration,
      };
      expiries.current.set(id, expiry);
      if (!held.current) startTimers();
    },
    [forget, startTimers],
  );

  useEffect(() => {
    const active = expiries.current;
    return () => {
      for (const { timer } of active.values()) clearTimeout(timer);
      active.clear();
      toastsStore.reset();
    };
  }, []);

  return { showMessage, dismiss, hold };
}
