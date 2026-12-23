/** How shortcut keys are written for people. The key matching itself is in shortcutBindings. */
import type { Translations } from '../i18n';
import { getShortcutAction, type Binding, type DefaultBinding, type ResolvedBindings, type ShortcutActionId } from './shortcutBindings';

/** What `navigator.keyboard.getLayoutMap()` returns: key code → the character on the user's layout. */
export type KeyboardLayout = ReadonlyMap<string, string>;

const NAMED_KEYS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
};

const PLAIN_KEYS: Readonly<Record<string, string>> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
};

function keyLabel(code: string, layout: KeyboardLayout | null): string {
  const named = NAMED_KEYS[code];
  if (named) return named;
  const fromLayout = layout?.get(code);
  if (fromLayout) return fromLayout.length === 1 ? fromLayout.toUpperCase() : fromLayout;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  return PLAIN_KEYS[code] ?? code;
}

/** How the modifier keys and Space are written in the user's language. */
export interface KeyNames {
  mod: string;
  alt: string;
  shift: string;
  space: string;
}

export const ENGLISH_KEY_NAMES: KeyNames = { mod: 'Ctrl', alt: 'Alt', shift: 'Shift', space: 'Space' };

/** The key names of a UI language. */
export function keyNamesFor(loc: Translations): KeyNames {
  const { keyCtrl, keyAlt, keyShift, keySpace } = loc.shortcuts;
  return { mod: keyCtrl, alt: keyAlt, shift: keyShift, space: keySpace };
}

/** Readable text for a combination, e.g. `Ctrl + Shift + K`. */
export function formatBinding(
  binding: Binding | DefaultBinding,
  layout: KeyboardLayout | null = null,
  names: KeyNames = ENGLISH_KEY_NAMES,
): string {
  if ('display' in binding && binding.display) {
    // A built-in label may spell out a modifier or Space (`Ctrl + +`): write those in the user's language.
    return binding.display.replace(/\bCtrl\b/g, names.mod).replace(/\bSpace\b/g, names.space);
  }
  const parts: string[] = [];
  if (binding.mod) parts.push(names.mod);
  if (binding.alt) parts.push(names.alt);
  if (binding.shift) parts.push(names.shift);
  parts.push(binding.code === 'Space' ? names.space : keyLabel(binding.code, layout));
  return parts.join(' + ');
}

/** All keys of an action, e.g. `F2 / Shift + M`. */
export function formatActionKeys(
  bindings: readonly DefaultBinding[],
  layout: KeyboardLayout | null = null,
  names: KeyNames = ENGLISH_KEY_NAMES,
): string {
  return bindings.map((b) => formatBinding(b, layout, names)).join(' / ');
}

const sameBinding = (a: Binding, b: Binding): boolean =>
  a.code === b.code && a.mod === b.mod && a.shift === b.shift && a.alt === b.alt;

/** Whether the bindings differ from the defaults. */
export function isCustomized(bindings: ResolvedBindings, id: ShortcutActionId): boolean {
  const defaults = getShortcutAction(id).defaults;
  const current = bindings[id];
  return current.length !== defaults.length || current.some((b, i) => !sameBinding(b, defaults[i]));
}
