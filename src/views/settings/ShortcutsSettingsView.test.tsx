import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ShortcutsSettingsView } from './ShortcutsSettingsView';
import { getTranslations } from '../../i18n';
import { SHORTCUTS_STORAGE_KEY } from '../../hooks/useShortcutBindings';
import { SHORTCUT_ACTIONS, getShortcutAction } from '../../utils/shortcutBindings';

const loc = getTranslations('en');
const STORAGE = SHORTCUTS_STORAGE_KEY;

const saved = () => JSON.parse(localStorage.getItem(STORAGE) ?? '{}') as Record<string, string>;
const keyDown = (code: string, key: string, mods: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { code, key, ...mods });
const changeButton = (label: string) => screen.getByRole('button', { name: `Change the shortcut for ${label}` });

describe('ShortcutsSettingsView', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('lists every action with its current keys', () => {
    render(<ShortcutsSettingsView loc={loc} />);
    for (const action of SHORTCUT_ACTIONS) {
      expect(screen.getAllByText(action.label(loc)).length).toBeGreaterThan(0);
    }
    expect(changeButton(loc.shortcuts.playPause).textContent).toBe('Space');
    expect(changeButton(loc.shortcuts.miniPlayer).textContent).toBe('F2 / Shift + M');
    expect(changeButton(loc.nav.stats).textContent).toBe('8');
  });

  it('shows the built-in keys of Esc and the command palette as fixed', () => {
    render(<ShortcutsSettingsView loc={loc} />);
    expect(screen.getAllByText(loc.shortcuts.fixedLabel)).toHaveLength(SHORTCUT_ACTIONS.filter((a) => a.fixed).length);
    expect(screen.queryByRole('button', { name: `Change the shortcut for ${loc.common.close}` })).toBeNull();
    expect(screen.queryByRole('button', { name: `Change the shortcut for ${loc.shortcuts.commandPalette}` })).toBeNull();
  });

  it('shows a key the user already changed', () => {
    localStorage.setItem(STORAGE, '{"nextTrack":"Mod+Alt+KeyN"}');
    render(<ShortcutsSettingsView loc={loc} />);
    expect(changeButton(loc.shortcuts.nextTrack).textContent).toBe('Ctrl + Alt + N');
    expect(screen.getByText(loc.shortcuts.customBadge)).toBeDefined();
  });

  describe('changing a key', () => {
    it('records the next combination, including Ctrl, Shift and Alt', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.nextTrack));
      expect(changeButton(loc.shortcuts.nextTrack).textContent).toBe(loc.shortcuts.pressKeys);

      keyDown('KeyN', 'N', { ctrlKey: true, shiftKey: true, altKey: true });

      expect(saved()).toEqual({ nextTrack: 'Mod+Alt+Shift+KeyN' });
      expect(changeButton(loc.shortcuts.nextTrack).textContent).toBe('Ctrl + Alt + Shift + N');
    });

    it('waits through a modifier on its own', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('ShiftLeft', 'Shift', { shiftKey: true });
      expect(saved()).toEqual({});
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe(loc.shortcuts.pressKeys);
    });

    it('Esc cancels without reaching the dialog behind it', () => {
      const dialogEsc = vi.fn();
      document.addEventListener('keydown', dialogEsc);
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));

      keyDown('Escape', 'Escape');

      expect(dialogEsc).not.toHaveBeenCalled();
      expect(saved()).toEqual({});
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe('S');
      document.removeEventListener('keydown', dialogEsc);
    });

    it('keeps the app’s own shortcuts quiet while it waits for a key', () => {
      const appShortcuts = vi.fn();
      window.addEventListener('keydown', appShortcuts);
      render(<ShortcutsSettingsView loc={loc} />);

      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('KeyU', 'u');
      expect(appShortcuts).not.toHaveBeenCalled();

      keyDown('KeyU', 'u');
      expect(appShortcuts).toHaveBeenCalledTimes(1);
      window.removeEventListener('keydown', appShortcuts);
    });

    it('lets Tab move focus on instead of trapping the keyboard', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      const tab = new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true });
      document.body.dispatchEvent(tab);
      expect(tab.defaultPrevented).toBe(false);
      expect(saved()).toEqual({});
    });

    it('refuses a reserved key and keeps waiting', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));

      keyDown('KeyK', 'k', { ctrlKey: true });
      expect(screen.getByText('Ctrl + K is reserved and cannot be assigned.')).toBeDefined();
      expect(saved()).toEqual({});
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe(loc.shortcuts.pressKeys);

      keyDown('KeyU', 'u');
      expect(saved()).toEqual({ shuffle: 'KeyU' });
      expect(screen.queryByText(/is reserved/)).toBeNull();
    });

    it('asks before taking a key another action uses, and swaps on request', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('KeyL', 'l');

      expect(screen.getByText(`L is already used by “${loc.shortcuts.loop}”.`)).toBeDefined();
      expect(saved()).toEqual({});

      fireEvent.click(screen.getByRole('button', { name: loc.shortcuts.swap }));
      expect(saved()).toEqual({ shuffle: 'KeyL', loop: 'KeyS' });
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe('L');
      expect(changeButton(loc.shortcuts.loop).textContent).toBe('S');
      expect(screen.queryByText(/is already used/)).toBeNull();
    });

    it('leaves everything as it was when the swap is cancelled', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('KeyL', 'l');
      fireEvent.click(screen.getByRole('button', { name: loc.common.cancel }));

      expect(saved()).toEqual({});
      expect(screen.queryByText(/is already used/)).toBeNull();
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe('S');
    });

    it('treats the key of a default with several keys as taken (Shift+M)', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('KeyM', 'M', { shiftKey: true });
      expect(screen.getByText(`Shift + M is already used by “${loc.shortcuts.miniPlayer}”.`)).toBeDefined();
    });

    it('swapping a key of an action with several keys leaves its other keys alone', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));
      keyDown('F2', 'F2');
      fireEvent.click(screen.getByRole('button', { name: loc.shortcuts.swap }));

      expect(saved()).toEqual({ shuffle: 'F2', miniPlayer: 'KeyS,~1' });
      expect(changeButton(loc.shortcuts.miniPlayer).textContent).toBe('S / Shift + M');
    });

    it.each([
      ['Ctrl + C', 'KeyC', 'c', { ctrlKey: true }],
      ['Ctrl + R', 'KeyR', 'r', { ctrlKey: true }],
      ['F5', 'F5', 'F5', {}],
      ['F12', 'F12', 'F12', {}],
    ])('refuses %s, which the WebView keeps for itself', (label, code, key, mods) => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));

      keyDown(code, key, mods);

      expect(screen.getByText(`${label} is reserved and cannot be assigned.`)).toBeDefined();
      expect(saved()).toEqual({});
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe(loc.shortcuts.pressKeys);
    });

    it('warns about a numpad key that produces a character a built-in reads', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(changeButton(loc.shortcuts.shuffle));

      keyDown('Numpad1', '1');

      expect(screen.getByText(`Num 1 is already used by “${loc.nav.nowPlaying}”.`)).toBeDefined();
    });
  });

  describe('resetting', () => {
    it('puts one action back to its defaults', () => {
      localStorage.setItem(STORAGE, '{"shuffle":"KeyU","loop":"KeyY"}');
      render(<ShortcutsSettingsView loc={loc} />);

      fireEvent.click(screen.getByRole('button', { name: `${loc.shortcuts.resetOne}: ${loc.shortcuts.shuffle}` }));

      expect(saved()).toEqual({ loop: 'KeyY' });
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe('S');
      expect(changeButton(loc.shortcuts.loop).textContent).toBe('Y');
    });

    it('offers no reset for an action that was not changed', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      expect(screen.queryByRole('button', { name: new RegExp(`^${loc.shortcuts.resetOne}`) })).toBeNull();
    });

    it('puts everything back after a confirmation', () => {
      localStorage.setItem(STORAGE, '{"shuffle":"KeyU","loop":"KeyY"}');
      render(<ShortcutsSettingsView loc={loc} />);

      fireEvent.click(screen.getByRole('button', { name: loc.shortcuts.resetAll }));
      expect(screen.getByText(loc.shortcuts.resetAllConfirm)).toBeDefined();
      expect(saved()).toEqual({ shuffle: 'KeyU', loop: 'KeyY' });

      const question = within(screen.getByRole('dialog', { name: loc.shortcuts.resetAll }));
      fireEvent.click(question.getByRole('button', { name: loc.shortcuts.resetAll }));
      expect(saved()).toEqual({});
      expect(changeButton(loc.shortcuts.shuffle).textContent).toBe('S');
      expect(changeButton(loc.shortcuts.loop).textContent).toBe('L');
    });

    it('keeps the choices when the confirmation is declined', () => {
      localStorage.setItem(STORAGE, '{"shuffle":"KeyU"}');
      render(<ShortcutsSettingsView loc={loc} />);
      fireEvent.click(screen.getByRole('button', { name: loc.shortcuts.resetAll }));
      fireEvent.click(screen.getByRole('button', { name: loc.common.cancel }));
      expect(saved()).toEqual({ shuffle: 'KeyU' });
      expect(screen.getByRole('button', { name: loc.shortcuts.resetAll })).toBeDefined();
    });

    it('has nothing to reset while every key is the default', () => {
      render(<ShortcutsSettingsView loc={loc} />);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: loc.shortcuts.resetAll }).disabled).toBe(true);
    });
  });

  it('keeps each category in its own group', () => {
    render(<ShortcutsSettingsView loc={loc} />);
    const dsp = screen.getByRole('region', { name: loc.shortcuts.catDsp });
    expect(within(dsp).getByText(getShortcutAction('resetDsp').label(loc))).toBeDefined();
  });
});
