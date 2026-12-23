import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistedState } from './usePersistedState';
import type { Translations } from '../i18n';
import {
  getShortcutAction,
  parseShortcutOverrides,
  resolveBindings,
  serializeBindingList,
  type Binding,
  type DefaultBinding,
  type ShortcutActionId,
  type ShortcutOverrides,
} from '../utils/shortcutBindings';
import { formatActionKeys, keyNamesFor, isCustomized, type KeyboardLayout } from '../utils/shortcutLabels';

export const SHORTCUTS_STORAGE_KEY = 'auralune_shortcuts';

const NO_OVERRIDES: ShortcutOverrides = {};

interface KeyboardLike {
  getLayoutMap?: () => Promise<KeyboardLayout>;
}

let layoutPromise: Promise<KeyboardLayout | null> | null = null;

/** The user's keyboard layout, where the browser can tell (`null` otherwise); read once. */
function loadKeyboardLayout(): Promise<KeyboardLayout | null> {
  if (layoutPromise) return layoutPromise;
  const keyboard = (navigator as Navigator & { keyboard?: KeyboardLike }).keyboard;
  layoutPromise = (keyboard?.getLayoutMap?.() ?? Promise.resolve(null)).catch(() => null);
  return layoutPromise;
}

/** The keyboard layout, so key labels show what is printed on the user's keys. */
export function useKeyboardLayout(): KeyboardLayout | null {
  const [layout, setLayout] = useState<KeyboardLayout | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadKeyboardLayout().then((map) => {
      if (!cancelled) setLayout(map);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return layout;
}

/**
 * The keys of every shortcut action: the defaults with the user's choices on top, saved in
 * local storage. Every component using it (hotkeys, Settings, the cheat sheet) stays in sync.
 */
export function useShortcutBindings() {
  const [overrides, setOverrides] = usePersistedState<ShortcutOverrides>(SHORTCUTS_STORAGE_KEY, NO_OVERRIDES, {
    parse: parseShortcutOverrides,
    serialize: JSON.stringify,
  });
  const bindings = useMemo(() => resolveBindings(overrides), [overrides]);

  /** Gives `id` one key combination of the user's choice (the caller checks for conflicts first). */
  const setBinding = useCallback(
    (id: ShortcutActionId, binding: Binding) => {
      const action = getShortcutAction(id);
      if (action.fixed) return;
      setOverrides((prev) => ({ ...prev, [id]: serializeBindingList([binding], action) }));
    },
    [setOverrides],
  );

  /**
   * Puts `binding` on `id` and hands `id`'s previous key to `otherId` in place of the combination
   * that clashed (`collided`). The rest of `otherId`'s keys stay as they were.
   */
  const swapBindings = useCallback(
    (id: ShortcutActionId, binding: Binding, otherId: ShortcutActionId, collided?: DefaultBinding) => {
      const action = getShortcutAction(id);
      const other = getShortcutAction(otherId);
      if (action.fixed || other.fixed) return;
      const previous = bindings[id][0];
      const otherKeys = bindings[otherId];
      const nextOtherKeys = collided && otherKeys.includes(collided) ? otherKeys.map((b) => (b === collided ? previous : b)) : [previous];
      setOverrides((prev) => ({
        ...prev,
        [id]: serializeBindingList([binding], action),
        [otherId]: serializeBindingList(nextOtherKeys, other),
      }));
    },
    [bindings, setOverrides],
  );

  const resetBinding = useCallback(
    (id: ShortcutActionId) => {
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [setOverrides],
  );

  const resetAll = useCallback(() => setOverrides(NO_OVERRIDES), [setOverrides]);

  const customized = useCallback((id: ShortcutActionId) => isCustomized(bindings, id), [bindings]);

  return { bindings, setBinding, swapBindings, resetBinding, resetAll, isCustomized: customized };
}

/** The keys of every action as text (e.g. 'F2 / Shift + M'), labelled for the user's keyboard layout and language. */
export function useShortcutKeyLabels(loc: Translations) {
  const { bindings } = useShortcutBindings();
  const layout = useKeyboardLayout();
  const names = useMemo(() => keyNamesFor(loc), [loc]);
  return useCallback((id: ShortcutActionId) => formatActionKeys(bindings[id], layout, names), [bindings, layout, names]);
}

/** A tooltip with the keys of an action appended: `Next track (Ctrl + → / N)`. */
export function useShortcutTitle(loc: Translations) {
  const keysOf = useShortcutKeyLabels(loc);
  return useCallback(
    (id: ShortcutActionId, label: string) => {
      const keys = keysOf(id);
      return keys ? `${label} (${keys})` : label;
    },
    [keysOf],
  );
}
