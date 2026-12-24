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
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const nextId = useRef(1);
  const config = useRef({ showInfo, maxVisible, durationMs });
  useEffect(() => {
    config.current = { showInfo, maxVisible, durationMs };
  });

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    toastsStore.set((list) => list.filter((t) => t.id !== id));
  }, []);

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
      if (duplicate) dismissTimer(duplicate.id);
      const next = [...withoutDuplicate, { id, level, text, action: action ?? duplicate?.action }];
      for (const t of next.slice(0, Math.max(0, next.length - max))) dismissTimer(t.id);
      toastsStore.set(next.slice(-max));
      const baseDuration = durations?.[level] ?? DEFAULT_DURATION[level];
      // A toast with a button stays long enough to reach it.
      const duration = action ? (action.durationMs ?? Math.max(baseDuration, ACTION_MIN_DURATION_MS)) : baseDuration;
      timers.current.set(id, setTimeout(() => dismiss(id), duration));

      function dismissTimer(oldId: number) {
        const timer = timers.current.get(oldId);
        if (timer) clearTimeout(timer);
        timers.current.delete(oldId);
      }
    },
    [dismiss],
  );

  useEffect(() => {
    const active = timers.current;
    return () => {
      for (const timer of active.values()) clearTimeout(timer);
      active.clear();
      toastsStore.reset();
    };
  }, []);

  return { showMessage, dismiss };
}
