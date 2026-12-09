// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  SHORTCUT_ACTIONS,
  bindingFromEvent,
  findConflict,
  findConflictDetail,
  formatActionKeys,
  formatBinding,
  getShortcutAction,
  isBrowserReserved,
  isCustomized,
  matchAction,
  parseBinding,
  parseShortcutOverrides,
  resolveBindings,
  serializeBinding,
  type Binding,
  type KeyEventLike,
  type ShortcutActionId,
} from './shortcutBindings';

const defaults = resolveBindings({});

const press = (code: string, key: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({
  code,
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe('default shortcuts', () => {
  it.each<[string, KeyEventLike, ShortcutActionId]>([
    ['Space', press('Space', ' '), 'playPause'],
    ['ArrowLeft', press('ArrowLeft', 'ArrowLeft'), 'seekBack'],
    ['ArrowRight', press('ArrowRight', 'ArrowRight'), 'seekForward'],
    ['ArrowUp', press('ArrowUp', 'ArrowUp'), 'volumeUp'],
    ['ArrowDown', press('ArrowDown', 'ArrowDown'), 'volumeDown'],
    ['M', press('KeyM', 'm'), 'mute'],
    ['F2', press('F2', 'F2'), 'miniPlayer'],
    ['Shift+M', press('KeyM', 'M', { shiftKey: true }), 'miniPlayer'],
    ['F11', press('F11', 'F11'), 'fullscreen'],
    ['Ctrl+ArrowLeft', press('ArrowLeft', 'ArrowLeft', { ctrlKey: true }), 'previousTrack'],
    ['P', press('KeyP', 'p'), 'previousTrack'],
    ['Ctrl+ArrowRight', press('ArrowRight', 'ArrowRight', { ctrlKey: true }), 'nextTrack'],
    ['N', press('KeyN', 'n'), 'nextTrack'],
    ['S', press('KeyS', 's'), 'shuffle'],
    ['L', press('KeyL', 'l'), 'loop'],
    ['Q', press('KeyQ', 'q'), 'queue'],
    ['T', press('KeyT', 't'), 'lyrics'],
    ['[', press('BracketLeft', '['), 'pitchDown'],
    [']', press('BracketRight', ']'), 'pitchUp'],
    ['-', press('Minus', '-'), 'tempoDown'],
    ['_ (Shift+Minus)', press('Minus', '_', { shiftKey: true }), 'tempoDown'],
    ['=', press('Equal', '='), 'tempoUp'],
    ['+ (Shift+Equal)', press('Equal', '+', { shiftKey: true }), 'tempoUp'],
    ['0', press('Digit0', '0'), 'resetDsp'],
    ['Numpad 0', press('Numpad0', '0'), 'resetDsp'],
    ['Ctrl+=', press('Equal', '=', { ctrlKey: true }), 'zoomIn'],
    ['Ctrl+Shift+= (the + key)', press('Equal', '+', { ctrlKey: true, shiftKey: true }), 'zoomIn'],
    ['Ctrl+NumpadAdd', press('NumpadAdd', '+', { ctrlKey: true }), 'zoomIn'],
    ['Ctrl+-', press('Minus', '-', { ctrlKey: true }), 'zoomOut'],
    ['Ctrl+NumpadSubtract', press('NumpadSubtract', '-', { ctrlKey: true }), 'zoomOut'],
    ['Ctrl+0', press('Digit0', '0', { ctrlKey: true }), 'resetScale'],
    ['Ctrl+Numpad0', press('Numpad0', '0', { ctrlKey: true }), 'resetScale'],
    ['F', press('KeyF', 'f'), 'searchLibrary'],
    ['Ctrl+F', press('KeyF', 'f', { ctrlKey: true }), 'searchLibrary'],
    ['Cmd+F', press('KeyF', 'f', { metaKey: true }), 'searchLibrary'],
    ['Ctrl+,', press('Comma', ',', { ctrlKey: true }), 'openSettings'],
    ['Ctrl+K', press('KeyK', 'k', { ctrlKey: true }), 'commandPalette'],
    ['1', press('Digit1', '1'), 'goPlayer'],
    ['2', press('Digit2', '2'), 'goLibrary'],
    ['3', press('Digit3', '3'), 'goPlaylists'],
    ['4', press('Digit4', '4'), 'goDsp'],
    ['5', press('Digit5', '5'), 'goSearch'],
    ['6', press('Digit6', '6'), 'goStemProjects'],
    ['7', press('Digit7', '7'), 'goRadio'],
    ['8', press('Digit8', '8'), 'goStats'],
    ['A', press('KeyA', 'a'), 'loopA'],
    ['B', press('KeyB', 'b'), 'loopB'],
    ['C', press('KeyC', 'c'), 'loopClear'],
    ['? on a US layout', press('Slash', '?', { shiftKey: true }), 'toggleHelp'],
    ['? typed on another key', press('Digit7', '?', { shiftKey: true }), 'toggleHelp'],
    ['Escape', press('Escape', 'Escape'), 'close'],
  ])('%s triggers the right action', (_name, event, expected) => {
    expect(matchAction(event, defaults)).toBe(expected);
  });

  it('every action has at least one default and a unique id', () => {
    const ids = SHORTCUT_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(SHORTCUT_ACTIONS.every((a) => a.defaults.length > 0)).toBe(true);
  });

  it('no two defaults collide', () => {
    for (const action of SHORTCUT_ACTIONS) {
      for (const binding of action.defaults) {
        expect(findConflict(defaults, action.id, binding)).toBeNull();
      }
    }
  });
});

describe('matchAction', () => {
  it('prefers an exact match over a tolerant one', () => {
    expect(matchAction(press('KeyM', 'M', { shiftKey: true }), defaults)).toBe('miniPlayer');
    expect(matchAction(press('ArrowRight', 'ArrowRight', { ctrlKey: true }), defaults)).toBe('nextTrack');
  });

  it('lets letters and arrows through with Shift held, as before', () => {
    expect(matchAction(press('KeyS', 'S', { shiftKey: true }), defaults)).toBe('shuffle');
    expect(matchAction(press('ArrowRight', 'ArrowRight', { shiftKey: true }), defaults)).toBe('seekForward');
  });

  it('lets the volume arrows through with Shift or Ctrl held (a finer or coarser step)', () => {
    expect(matchAction(press('ArrowUp', 'ArrowUp', { shiftKey: true }), defaults)).toBe('volumeUp');
    expect(matchAction(press('ArrowUp', 'ArrowUp', { ctrlKey: true }), defaults)).toBe('volumeUp');
    expect(matchAction(press('ArrowDown', 'ArrowDown', { ctrlKey: true }), defaults)).toBe('volumeDown');
  });

  it('does not fire a bare key with Ctrl or Alt held', () => {
    expect(matchAction(press('KeyT', 't', { ctrlKey: true }), defaults)).toBeNull();
    expect(matchAction(press('KeyS', 's', { altKey: true }), defaults)).toBeNull();
    expect(matchAction(press('Digit1', '1', { ctrlKey: true }), defaults)).toBeNull();
    expect(matchAction(press('ArrowLeft', 'ArrowLeft', { altKey: true }), defaults)).toBeNull();
  });

  it('returns null for a key without a shortcut', () => {
    expect(matchAction(press('KeyZ', 'z'), defaults)).toBeNull();
    expect(matchAction(press('Digit9', '9'), defaults)).toBeNull();
  });

  it('matches letters by position, so they work on a non-Latin layout', () => {
    expect(matchAction(press('KeyS', 'ы'), defaults)).toBe('shuffle');
  });
});

describe('serializeBinding / parseBinding', () => {
  it('round-trips every combination of modifiers', () => {
    for (const mod of [false, true]) {
      for (const shift of [false, true]) {
        for (const alt of [false, true]) {
          const binding = { code: 'KeyK', mod, shift, alt };
          expect(parseBinding(serializeBinding(binding))).toEqual(binding);
        }
      }
    }
  });

  it('writes modifiers in a fixed order', () => {
    expect(serializeBinding({ code: 'KeyK', mod: true, shift: true, alt: true })).toBe('Mod+Alt+Shift+KeyK');
  });

  it.each([42, null, '', 'Mod+', 'Mod+Mod+KeyK', 'Super+KeyK', 'Escape', 'Mod+Tab', 'Key K', 'KeyK+KeyL'])(
    'rejects %p',
    (value) => {
      expect(parseBinding(value)).toBeNull();
    },
  );
});

describe('bindingFromEvent', () => {
  it('records the code with Ctrl or Cmd as one modifier', () => {
    expect(bindingFromEvent(press('KeyN', 'n', { metaKey: true, shiftKey: true }))).toEqual({
      code: 'KeyN',
      mod: true,
      shift: true,
      alt: false,
    });
  });

  it.each(['ShiftLeft', 'ControlRight', 'AltLeft', 'MetaLeft', 'Escape', 'Tab', 'Enter', 'CapsLock'])(
    'does not accept %s',
    (code) => {
      expect(bindingFromEvent(press(code, code))).toBeNull();
    },
  );
});

describe('resolveBindings', () => {
  it('uses the defaults when nothing was changed', () => {
    for (const action of SHORTCUT_ACTIONS) expect(defaults[action.id]).toEqual(action.defaults);
  });

  it('replaces all of an action’s defaults with the one chosen key', () => {
    const resolved = resolveBindings({ miniPlayer: 'Alt+KeyU' });
    expect(resolved.miniPlayer).toEqual([{ code: 'KeyU', mod: false, shift: false, alt: true }]);
    expect(matchAction(press('F2', 'F2'), resolved)).toBeNull();
    expect(matchAction(press('KeyU', 'u', { altKey: true }), resolved)).toBe('miniPlayer');
  });

  it('frees the old key of a rebound action', () => {
    const resolved = resolveBindings({ nextTrack: 'Alt+KeyN' });
    expect(matchAction(press('KeyN', 'n'), resolved)).toBeNull();
    expect(matchAction(press('KeyN', 'n', { altKey: true }), resolved)).toBe('nextTrack');
  });

  it('ignores unknown actions, fixed actions and unreadable keys', () => {
    const resolved = resolveBindings({
      nope: 'KeyU',
      close: 'KeyU',
      commandPalette: 'KeyU',
      shuffle: 'not a key',
    } as never);
    expect(resolved).toEqual(defaults);
  });

  it('drops a key that is already used by another action', () => {
    const resolved = resolveBindings({ shuffle: 'KeyN' });
    expect(resolved.shuffle).toEqual(getShortcutAction('shuffle').defaults);
    expect(resolved.nextTrack).toEqual(getShortcutAction('nextTrack').defaults);
  });

  it('drops a key reserved for a fixed action', () => {
    expect(resolveBindings({ shuffle: 'Mod+KeyK' }).shuffle).toEqual(getShortcutAction('shuffle').defaults);
  });

  it('keeps the first of two actions given the same key', () => {
    const resolved = resolveBindings({ shuffle: 'KeyU', loop: 'KeyU' });
    expect(resolved.shuffle[0].code).toBe('KeyU');
    expect(resolved.loop).toEqual(getShortcutAction('loop').defaults);
  });

  it('allows two actions to swap keys', () => {
    const resolved = resolveBindings({ shuffle: 'KeyL', loop: 'KeyS' });
    expect(matchAction(press('KeyL', 'l'), resolved)).toBe('shuffle');
    expect(matchAction(press('KeyS', 's'), resolved)).toBe('loop');
  });
});

describe('parseShortcutOverrides', () => {
  it('keeps valid entries in a normalised form', () => {
    expect(parseShortcutOverrides('{"shuffle":"Shift+Mod+KeyU"}')).toEqual({ shuffle: 'Mod+Shift+KeyU' });
  });

  it.each(['not json', '[]', 'null', '"text"'])('treats %s as unusable', (raw) => {
    expect(parseShortcutOverrides(raw)).toBeUndefined();
  });

  it('drops unknown ids, fixed actions and bad values', () => {
    expect(parseShortcutOverrides('{"nope":"KeyU","close":"KeyU","loop":5,"queue":"KeyU"}')).toEqual({ queue: 'KeyU' });
  });
});

describe('findConflict', () => {
  it('names the action that already uses the key', () => {
    expect(findConflict(defaults, 'shuffle', { code: 'KeyN', mod: false, shift: false, alt: false })).toBe('nextTrack');
  });

  it('treats a key an action reads by character as taken whatever Shift does', () => {
    expect(findConflict(defaults, 'shuffle', { code: 'Equal', mod: false, shift: true, alt: false })).toBe('tempoUp');
  });

  it('reports the fixed action for a reserved key', () => {
    const found = findConflict(defaults, 'shuffle', { code: 'KeyK', mod: true, shift: false, alt: false });
    expect(found).toBe('commandPalette');
    expect(getShortcutAction(found as ShortcutActionId).fixed).toBe(true);
  });

  it('is clear for a free key and ignores the action’s own key', () => {
    expect(findConflict(defaults, 'shuffle', { code: 'KeyU', mod: false, shift: false, alt: false })).toBeNull();
    expect(findConflict(defaults, 'shuffle', { code: 'KeyS', mod: false, shift: false, alt: false })).toBeNull();
  });
});

describe('formatting', () => {
  it('labels arrows, Space and function keys', () => {
    expect(formatBinding({ code: 'ArrowLeft', mod: true, shift: false, alt: false })).toBe('Ctrl + ←');
    expect(formatBinding({ code: 'F2', mod: false, shift: false, alt: false })).toBe('F2');
    expect(formatBinding({ code: 'KeyM', mod: false, shift: true, alt: true })).toBe('Alt + Shift + M');
  });

  it('prefers the layout’s own character when the browser reports it', () => {
    const layout = new Map([['KeyZ', 'y']]);
    expect(formatBinding({ code: 'KeyZ', mod: false, shift: false, alt: false }, layout)).toBe('Y');
  });

  it('shows the built-in label of a default and joins all keys of an action', () => {
    expect(formatActionKeys(defaults.toggleHelp)).toBe('?');
    expect(formatActionKeys(defaults.miniPlayer)).toBe('F2 / Shift + M');
    expect(formatActionKeys(defaults.previousTrack)).toBe('Ctrl + ← / P');
    expect(formatActionKeys(defaults.zoomIn)).toBe('Ctrl + + / Ctrl + Num +');
  });
});

describe('translated key names', () => {
  const german = { mod: 'Strg', alt: 'Alt', shift: 'Umschalt', space: 'Leertaste' };

  it('writes the modifiers and Space in the given language', () => {
    expect(formatBinding({ code: 'KeyM', mod: true, shift: true, alt: true }, null, german)).toBe('Strg + Alt + Umschalt + M');
    expect(formatBinding({ code: 'Space', mod: false, shift: false, alt: false }, null, german)).toBe('Leertaste');
  });

  it('translates the built-in labels too', () => {
    expect(formatActionKeys(defaults.playPause, null, german)).toBe('Leertaste');
    expect(formatActionKeys(defaults.zoomIn, null, german)).toBe('Strg + + / Strg + Num +');
    expect(formatActionKeys(defaults.toggleHelp, null, german)).toBe('?');
  });

  it('keeps English names when none are given', () => {
    expect(formatActionKeys(defaults.playPause)).toBe('Space');
  });
});

describe('isCustomized', () => {
  it('is true only for a changed action', () => {
    const resolved = resolveBindings({ shuffle: 'KeyU' });
    expect(isCustomized(resolved, 'shuffle')).toBe(true);
    expect(isCustomized(resolved, 'loop')).toBe(false);
  });
});

describe('user keys are matched before the characters a built-in reads', () => {
  it('keeps a key the user put on the numpad away from Go to player', () => {
    const resolved = resolveBindings({ queue: 'Numpad1' });
    expect(matchAction(press('Numpad1', '1'), resolved)).toBe('queue');
    expect(matchAction(press('Digit1', '1'), resolved)).toBe('goPlayer');
  });

  it('keeps NumpadAdd away from Tempo up, which still answers to +', () => {
    const resolved = resolveBindings({ shuffle: 'NumpadAdd' });
    expect(matchAction(press('NumpadAdd', '+'), resolved)).toBe('shuffle');
    expect(matchAction(press('Equal', '+', { shiftKey: true }), resolved)).toBe('tempoUp');
  });

  it('still lets a character default work on another layout', () => {
    // `?` sits on another physical key on some layouts.
    expect(matchAction(press('Minus', '?', { shiftKey: true }), defaults)).toBe('toggleHelp');
  });
});

describe('findConflict with the character a key produces', () => {
  const numpad1 = { code: 'Numpad1', mod: false, shift: false, alt: false };

  it('flags a key that produces a character a built-in reads', () => {
    expect(findConflict(defaults, 'shuffle', numpad1, '1')).toBe('goPlayer');
    expect(findConflict(defaults, 'shuffle', { ...numpad1, code: 'NumpadAdd' }, '+')).toBe('tempoUp');
  });

  it('ignores the character when it is not known or does not match', () => {
    expect(findConflict(defaults, 'shuffle', numpad1)).toBeNull();
    expect(findConflict(defaults, 'shuffle', numpad1, 'x')).toBeNull();
  });

  it('needs the same modifiers for a character match', () => {
    expect(findConflict(defaults, 'shuffle', { ...numpad1, mod: true }, '1')).toBeNull();
  });

  it('names the combination of the other action that clashes', () => {
    const found = findConflictDetail(defaults, 'shuffle', { code: 'F2', mod: false, shift: false, alt: false });
    expect(found?.id).toBe('miniPlayer');
    expect(found?.binding).toBe(getShortcutAction('miniPlayer').defaults[0]);
  });
});

describe('isBrowserReserved', () => {
  const combo = (code: string, extra: Partial<Binding> = {}): Binding => ({
    code,
    mod: false,
    shift: false,
    alt: false,
    ...extra,
  });

  it.each(['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyY', 'KeyW', 'KeyR'])('reserves Ctrl+%s', (code) => {
    expect(isBrowserReserved(combo(code, { mod: true }))).toBe(true);
    expect(isBrowserReserved(combo(code, { mod: true, shift: true }))).toBe(true);
  });

  it('reserves F5 and F12 with any modifiers', () => {
    expect(isBrowserReserved(combo('F5'))).toBe(true);
    expect(isBrowserReserved(combo('F12', { shift: true }))).toBe(true);
  });

  it('leaves plain letters and other Ctrl combinations free', () => {
    expect(isBrowserReserved(combo('KeyC'))).toBe(false);
    expect(isBrowserReserved(combo('KeyU', { mod: true }))).toBe(false);
    expect(isBrowserReserved(combo('F2'))).toBe(false);
  });

  it('is never true for a built-in shortcut', () => {
    for (const action of SHORTCUT_ACTIONS) {
      for (const binding of action.defaults) expect(isBrowserReserved(binding)).toBe(false);
    }
  });
});

describe('several keys per action', () => {
  it('reads a comma-separated list and the ~N reference to a built-in key', () => {
    const resolved = resolveBindings({ miniPlayer: 'KeyU,~1' });
    expect(resolved.miniPlayer).toEqual([
      { code: 'KeyU', mod: false, shift: false, alt: false },
      getShortcutAction('miniPlayer').defaults[1],
    ]);
    expect(matchAction(press('KeyM', 'M', { shiftKey: true }), resolved)).toBe('miniPlayer');
    expect(matchAction(press('F2', 'F2'), resolved)).toBeNull();
  });

  it('keeps the characters of a referenced built-in key', () => {
    const resolved = resolveBindings({ zoomIn: '~0,KeyU' });
    expect(matchAction(press('Equal', '+', { ctrlKey: true, shiftKey: true }), resolved)).toBe('zoomIn');
  });

  it('falls back to the defaults when any key of the list clashes with another action', () => {
    const resolved = resolveBindings({ shuffle: 'KeyU,KeyN' });
    expect(resolved.shuffle).toEqual(getShortcutAction('shuffle').defaults);
  });

  it('normalises a saved list and drops lists with unreadable parts', () => {
    expect(parseShortcutOverrides('{"miniPlayer":"Shift+Mod+KeyU,~1","loop":"KeyU,Bad+KeyX","queue":"~9"}')).toEqual({
      miniPlayer: 'Mod+Shift+KeyU,~1',
    });
  });
});
