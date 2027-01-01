/**
 * The keyboard shortcut model: every global shortcut is an *action* with default key combinations,
 * and a user may replace an action's keys with one combination of their own.
 *
 * Keys are matched by the physical key (`KeyboardEvent.code`) plus Ctrl/Cmd, Alt and Shift, so
 * letters work on every keyboard layout. Defaults may also carry `chars` (matched against
 * `KeyboardEvent.key`), which keeps symbols such as `?`, `+` and `[` working on layouts where
 * they sit on another key.
 */
import type { Translations } from '../i18n';
import type { MainTabType } from '../types/navigation';
import { parseJsonObject } from './json';

/** A key combination. `mod` is Ctrl on Linux and Windows, Cmd on macOS. */
export interface Binding {
  code: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

/** A built-in combination; user bindings never carry `chars` or `display`. */
export interface DefaultBinding extends Binding {
  /** Characters (`KeyboardEvent.key`) that also trigger it; Shift is ignored for these. */
  chars?: readonly string[];
  /** How the combination is shown instead of the generated label (e.g. `?`). */
  display?: string;
}

/** Groups of actions, in the order they are listed. */
export const SHORTCUT_CATEGORIES = ['playback', 'navigation', 'dsp', 'view', 'views', 'loop'] as const;
type ShortcutCategory = (typeof SHORTCUT_CATEGORIES)[number];

interface ActionSpec {
  id: string;
  category: ShortcutCategory;
  defaults: readonly DefaultBinding[];
  /** Cannot be rebound: shown read-only and never given to another action. */
  fixed?: boolean;
  /** The arrow keys change a step size with Shift / Ctrl held (volume), so those are tolerated. */
  stepModifiers?: boolean;
  label: (loc: Translations) => string;
}

const key = (code: string, extra: Partial<Omit<DefaultBinding, 'code'>> = {}): DefaultBinding => ({
  code,
  mod: false,
  shift: false,
  alt: false,
  ...extra,
});

const digit = (n: number): DefaultBinding => key(`Digit${n}`, { chars: [String(n)] });

const ACTIONS = [
  { id: 'playPause', category: 'playback', defaults: [key('Space', { chars: [' '], display: 'Space' })], label: (l) => l.shortcuts.playPause },
  { id: 'seekBack', category: 'playback', defaults: [key('ArrowLeft')], label: (l) => l.shortcuts.seekBack },
  { id: 'seekForward', category: 'playback', defaults: [key('ArrowRight')], label: (l) => l.shortcuts.seekForward },
  { id: 'volumeUp', category: 'playback', defaults: [key('ArrowUp')], stepModifiers: true, label: (l) => l.shortcuts.volUp },
  { id: 'volumeDown', category: 'playback', defaults: [key('ArrowDown')], stepModifiers: true, label: (l) => l.shortcuts.volDown },
  { id: 'mute', category: 'playback', defaults: [key('KeyM')], label: (l) => l.shortcuts.muteUnmute },
  { id: 'miniPlayer', category: 'playback', defaults: [key('F2'), key('KeyM', { shift: true })], label: (l) => l.shortcuts.miniPlayer },
  { id: 'fullscreen', category: 'playback', defaults: [key('F11')], label: (l) => l.shortcuts.fullscreen },

  { id: 'previousTrack', category: 'navigation', defaults: [key('ArrowLeft', { mod: true }), key('KeyP')], label: (l) => l.shortcuts.prevTrack },
  { id: 'nextTrack', category: 'navigation', defaults: [key('ArrowRight', { mod: true }), key('KeyN')], label: (l) => l.shortcuts.nextTrack },
  { id: 'shuffle', category: 'navigation', defaults: [key('KeyS')], label: (l) => l.shortcuts.shuffle },
  { id: 'loop', category: 'navigation', defaults: [key('KeyL')], label: (l) => l.shortcuts.loop },
  { id: 'queue', category: 'navigation', defaults: [key('KeyQ')], label: (l) => l.nav.queue },
  { id: 'lyrics', category: 'navigation', defaults: [key('KeyT')], label: (l) => l.shortcuts.lyrics },

  { id: 'pitchDown', category: 'dsp', defaults: [key('BracketLeft', { chars: ['['] })], label: (l) => l.shortcuts.pitchDown },
  { id: 'pitchUp', category: 'dsp', defaults: [key('BracketRight', { chars: [']'] })], label: (l) => l.shortcuts.pitchUp },
  { id: 'tempoDown', category: 'dsp', defaults: [key('Minus', { chars: ['-', '_'], display: '-' })], label: (l) => l.shortcuts.tempoDown },
  { id: 'tempoUp', category: 'dsp', defaults: [key('Equal', { chars: ['=', '+'], display: '+' })], label: (l) => l.shortcuts.tempoUp },
  { id: 'resetDsp', category: 'dsp', defaults: [key('Digit0', { chars: ['0'] })], label: (l) => l.shortcuts.resetDsp },

  {
    id: 'zoomIn',
    category: 'view',
    defaults: [key('Equal', { mod: true, chars: ['=', '+'], display: 'Ctrl + +' }), key('NumpadAdd', { mod: true })],
    label: (l) => l.shortcuts.zoomIn,
  },
  {
    id: 'zoomOut',
    category: 'view',
    defaults: [key('Minus', { mod: true, chars: ['-', '_'], display: 'Ctrl + -' }), key('NumpadSubtract', { mod: true })],
    label: (l) => l.shortcuts.zoomOut,
  },
  {
    id: 'resetScale',
    category: 'view',
    defaults: [key('Digit0', { mod: true, chars: ['0'] }), key('Numpad0', { mod: true })],
    label: (l) => l.shortcuts.resetUiScale,
  },
  { id: 'searchLibrary', category: 'view', defaults: [key('KeyF'), key('KeyF', { mod: true })], label: (l) => l.shortcuts.searchLibrary },
  { id: 'nextVisualizer', category: 'view', defaults: [key('KeyV')], label: (l) => l.shortcuts.nextVisualizer },
  { id: 'openSettings', category: 'view', defaults: [key('Comma', { mod: true, chars: [','] })], label: (l) => l.settings.title },
  { id: 'commandPalette', category: 'view', defaults: [key('KeyK', { mod: true })], fixed: true, label: (l) => l.shortcuts.commandPalette },

  { id: 'goPlayer', category: 'views', defaults: [digit(1)], label: (l) => l.nav.nowPlaying },
  { id: 'goLibrary', category: 'views', defaults: [digit(2)], label: (l) => l.nav.library },
  { id: 'goPlaylists', category: 'views', defaults: [digit(3)], label: (l) => l.nav.playlists },
  { id: 'goDsp', category: 'views', defaults: [digit(4)], label: (l) => l.nav.dsp },
  { id: 'goSearch', category: 'views', defaults: [digit(5)], label: (l) => l.nav.search },
  { id: 'goStemProjects', category: 'views', defaults: [digit(6)], label: (l) => l.nav.stemProjects },
  { id: 'goRadio', category: 'views', defaults: [digit(7)], label: (l) => l.nav.radio },
  { id: 'goStats', category: 'views', defaults: [digit(8)], label: (l) => l.nav.stats },

  { id: 'loopA', category: 'loop', defaults: [key('KeyA')], label: (l) => l.shortcuts.loopA },
  { id: 'loopB', category: 'loop', defaults: [key('KeyB')], label: (l) => l.shortcuts.loopB },
  { id: 'loopClear', category: 'loop', defaults: [key('KeyC')], label: (l) => l.shortcuts.loopClear },
  {
    id: 'toggleHelp',
    category: 'loop',
    defaults: [key('Slash', { shift: true, chars: ['?'], display: '?' })],
    label: (l) => l.shortcuts.toggleHelp,
  },
  { id: 'close', category: 'loop', defaults: [key('Escape')], fixed: true, label: (l) => l.common.close },
] as const satisfies readonly ActionSpec[];

export type ShortcutActionId = (typeof ACTIONS)[number]['id'];

interface ShortcutAction extends ActionSpec {
  id: ShortcutActionId;
}

/** All shortcut actions, in the order they are listed and matched. */
export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = ACTIONS;

const ACTIONS_BY_ID: ReadonlyMap<ShortcutActionId, ShortcutAction> = new Map(SHORTCUT_ACTIONS.map((a) => [a.id, a]));

export function getShortcutAction(id: ShortcutActionId): ShortcutAction {
  const action = ACTIONS_BY_ID.get(id);
  if (!action) throw new Error(`Unknown shortcut action: ${id}`);
  return action;
}

/** Heading of a group of actions. */
export function shortcutCategoryLabel(category: ShortcutCategory, { shortcuts }: Translations): string {
  const labels: Record<ShortcutCategory, string> = {
    playback: shortcuts.catPlayback,
    navigation: shortcuts.catNavigation,
    dsp: shortcuts.catDsp,
    view: shortcuts.viewAndUiScale,
    views: shortcuts.catViews,
    loop: shortcuts.catLoop,
  };
  return labels[category];
}

/** Main view each `go…` action opens. */
export const VIEW_ACTION_TABS: Readonly<Partial<Record<ShortcutActionId, MainTabType>>> = {
  goPlayer: 'player',
  goLibrary: 'library',
  goPlaylists: 'playlists',
  goDsp: 'dsp',
  goSearch: 'search',
  goStemProjects: 'stem-projects',
  goRadio: 'radio',
  goStats: 'stats',
};

// ---------------------------------------------------------------------------
// Bindings in use: defaults, with the user's choices on top.
// ---------------------------------------------------------------------------

/**
 * What is saved: only the actions the user changed. Each value is a comma-separated list of
 * serialized `Binding`s (usually just one). `~N` stands for the action's own Nth built-in
 * combination, so a swap can keep it with its `chars`.
 */
export type ShortcutOverrides = Partial<Record<ShortcutActionId, string>>;

/** Most combinations one action may hold. */
const MAX_BINDINGS_PER_ACTION = 4;
const DEFAULT_REF = /^~(\d+)$/;

/** Reads a saved list of combinations for `action`; `null` when any part is unreadable. */
function parseBindingList(text: unknown, action: ShortcutAction): DefaultBinding[] | null {
  if (typeof text !== 'string') return null;
  const parts = text.split(',');
  if (parts.length > MAX_BINDINGS_PER_ACTION) return null;
  const list: DefaultBinding[] = [];
  for (const part of parts) {
    const ref = DEFAULT_REF.exec(part);
    const parsed = ref ? action.defaults[Number(ref[1])] : parseBinding(part);
    if (!parsed) return null;
    list.push(parsed);
  }
  return list;
}

/** Text form of a list of combinations; the action's own built-in ones are written as `~N`. */
export function serializeBindingList(list: readonly DefaultBinding[], action: ShortcutAction): string {
  return list
    .map((b) => {
      const index = action.defaults.indexOf(b);
      return index >= 0 ? `~${index}` : serializeBinding(b);
    })
    .join(',');
}

/** The combinations that currently trigger each action. */
export type ResolvedBindings = Readonly<Record<ShortcutActionId, readonly DefaultBinding[]>>;

/** The parts of a `KeyboardEvent` the matcher reads. */
export type KeyEventLike = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

const MODIFIER_ORDER = ['Mod', 'Alt', 'Shift'] as const;

/** Keys that cannot be assigned: a dialog's Esc, activating the focused control, and the focus keys. */
const UNASSIGNABLE_CODES: ReadonlySet<string> = new Set([
  'Escape',
  'Tab',
  'Enter',
  'NumpadEnter',
  'ContextMenu',
  'ControlLeft',
  'ControlRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'AltGraph',
  'CapsLock',
  'Dead',
  'Unidentified',
]);

/** Text form of a binding, e.g. `Mod+Shift+KeyK`. */
export function serializeBinding({ code, mod, shift, alt }: Binding): string {
  const flags = { Mod: mod, Alt: alt, Shift: shift };
  return [...MODIFIER_ORDER.filter((name) => flags[name]), code].join('+');
}

/** Reads `serializeBinding` output; `null` for anything else. */
export function parseBinding(text: unknown): Binding | null {
  if (typeof text !== 'string') return null;
  const parts = text.split('+');
  const code = parts.pop() ?? '';
  if (!/^[A-Za-z0-9]+$/.test(code) || UNASSIGNABLE_CODES.has(code)) return null;
  const names = new Set(parts);
  const known = MODIFIER_ORDER.filter((name) => names.has(name));
  if (known.length !== parts.length) return null;
  return { code, mod: names.has('Mod'), shift: names.has('Shift'), alt: names.has('Alt') };
}

/** The combination a key press makes; `null` for a modifier on its own and for keys that cannot be assigned. */
export function bindingFromEvent(e: KeyEventLike): Binding | null {
  if (!e.code || UNASSIGNABLE_CODES.has(e.code)) return null;
  return { code: e.code, mod: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey };
}

/**
 * Whether two combinations would fire on the same key press. A `chars` default ignores Shift, and
 * answers to the character a key produces (`key`, when known) whatever physical key makes it.
 */
function collides(candidate: Binding, other: DefaultBinding, key?: string): boolean {
  if (candidate.mod !== other.mod || candidate.alt !== other.alt) return false;
  if (key !== undefined && other.chars?.includes(key)) return true;
  if (candidate.code !== other.code) return false;
  return candidate.shift === other.shift || Boolean(other.chars?.length);
}

/** An action's combination that would also fire on a candidate. */
interface ShortcutConflict {
  id: ShortcutActionId;
  binding: DefaultBinding;
}

/**
 * The action (other than `except`) whose keys would also fire on `candidate`, with the one
 * combination that clashes. `key` is the character the candidate key press produced, if known.
 */
export function findConflict(
  bindings: ResolvedBindings,
  except: ShortcutActionId,
  candidate: Binding,
  key?: string,
): ShortcutConflict | null {
  for (const action of SHORTCUT_ACTIONS) {
    if (action.id === except) continue;
    const binding = bindings[action.id].find((b) => collides(candidate, b, key));
    if (binding) return { id: action.id, binding };
  }
  return null;
}

/** Combinations the browser engine keeps for itself (copy, paste, reload, DevTools, …). */
const RESERVED_MOD_CODES = new Set(['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyY', 'KeyW', 'KeyR']);

/** Whether the WebView handles `binding` itself, so an app shortcut on it would misfire or never fire. */
export function isBrowserReserved(binding: Binding): boolean {
  if (binding.code === 'F5' || binding.code === 'F12') return true;
  return binding.mod && !binding.alt && RESERVED_MOD_CODES.has(binding.code);
}

/**
 * Applies the saved choices over the defaults. Unknown actions, fixed actions, unreadable keys and
 * keys that clash with another action are ignored, so a hand-edited or outdated value is harmless.
 */
export function resolveBindings(overrides: ShortcutOverrides): ResolvedBindings {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every action id gets an entry.
  const resolved = Object.fromEntries(
    SHORTCUT_ACTIONS.map(({ id, defaults }) => [id, defaults]),
  ) as Record<ShortcutActionId, readonly DefaultBinding[]>;
  for (const action of SHORTCUT_ACTIONS) {
    const list = action.fixed ? null : parseBindingList(overrides[action.id], action);
    if (list) resolved[action.id] = list;
  }

  // Where two actions end up on the same key, the one earlier in the list keeps its choice and the
  // other falls back to its defaults. Falling back can expose another clash, so repeat until stable.
  const lastFirst = [...SHORTCUT_ACTIONS].reverse();
  const clashes = ({ id, defaults }: ShortcutAction) =>
    resolved[id] !== defaults && resolved[id].some((binding) => findConflict(resolved, id, binding));
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const action of lastFirst) {
      if (!clashes(action)) continue;
      resolved[action.id] = action.defaults;
      hasChanged = true;
    }
  }
  return resolved;
}

/** Parses the saved text; unreadable text is treated as "nothing changed". */
export function parseShortcutOverrides(raw: string): ShortcutOverrides | undefined {
  const saved = parseJsonObject(raw);
  if (!saved) return undefined;

  const clean: ShortcutOverrides = {};
  for (const action of SHORTCUT_ACTIONS) {
    const list = action.fixed ? null : parseBindingList(saved[action.id], action);
    if (list) clean[action.id] = serializeBindingList(list, action);
  }
  return clean;
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

const SHIFT_TOLERANT_CODE = /^(Key[A-Z]|Arrow(Up|Down|Left|Right)|Space)$/;

const hasMod = (e: KeyEventLike) => e.ctrlKey || e.metaKey;

const matchesByCode = (e: KeyEventLike, b: DefaultBinding): boolean =>
  hasMod(e) === b.mod && e.altKey === b.alt && e.code === b.code && e.shiftKey === b.shift;

const matchesByChar = (e: KeyEventLike, b: DefaultBinding): boolean =>
  hasMod(e) === b.mod && e.altKey === b.alt && Boolean(b.chars?.includes(e.key));

function matchesLoosely(e: KeyEventLike, b: DefaultBinding, action: ShortcutAction): boolean {
  if (e.altKey !== b.alt || e.code !== b.code) return false;
  // Volume arrows tolerate Shift / Ctrl (a finer / coarser step); letters and arrows tolerate Shift.
  const modOk = hasMod(e) === b.mod || (Boolean(action.stepModifiers) && b.code.startsWith('Arrow') && !b.mod);
  const shiftOk = e.shiftKey === b.shift || (!b.shift && SHIFT_TOLERANT_CODE.test(b.code));
  return modOk && shiftOk;
}

/**
 * The action a key press triggers, or `null`. The physical key wins first (so a key the user chose,
 * such as Numpad 1, is not taken over by a built-in that reads the character `1`), then the
 * character a built-in reads, then the tolerant matches. An exact match always wins over a tolerant
 * one, so `Shift+M` is the mini player while `M` (even with Shift held by mistake elsewhere) stays mute.
 */
export function matchAction(e: KeyEventLike, bindings: ResolvedBindings): ShortcutActionId | null {
  if (!e.code && !e.key) return null;
  for (const matches of [matchesByCode, matchesByChar, matchesLoosely]) {
    const action = SHORTCUT_ACTIONS.find((a) => bindings[a.id].some((b) => matches(e, b, a)));
    if (action) return action.id;
  }
  return null;
}
