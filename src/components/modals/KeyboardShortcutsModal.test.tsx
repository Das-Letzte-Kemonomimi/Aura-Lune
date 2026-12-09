import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { KeyboardShortcutsModal } from './KeyboardShortcutsModal';
import { getTranslations } from '../../i18n';
import { OPEN_SETTINGS_EVENT } from '../../state/settingsNavigation';
import { SHORTCUT_ACTIONS } from '../../utils/shortcutBindings';

const loc = getTranslations('en');

describe('KeyboardShortcutsModal', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('renders nothing while closed', () => {
    const { container } = render(<KeyboardShortcutsModal isOpen={false} onClose={vi.fn()} loc={loc} />);
    expect(container.textContent).toBe('');
  });

  it('lists every action with its default keys', () => {
    render(<KeyboardShortcutsModal isOpen onClose={vi.fn()} loc={loc} />);
    for (const action of SHORTCUT_ACTIONS) {
      expect(screen.getAllByText(action.label(loc)).length).toBeGreaterThan(0);
    }
    const playback = screen.getByText(loc.shortcuts.catPlayback).closest('div') as HTMLElement;
    expect(within(playback).getByText('F2 / Shift + M')).toBeDefined();
    const views = screen.getByText(loc.shortcuts.catViews).closest('div') as HTMLElement;
    expect(within(views).getByText('8')).toBeDefined();
  });

  it('shows a key the user changed', () => {
    localStorage.setItem('auralune_shortcuts', '{"nextTrack":"Mod+Alt+KeyN"}');
    render(<KeyboardShortcutsModal isOpen onClose={vi.fn()} loc={loc} />);
    expect(screen.getByText('Ctrl + Alt + N')).toBeDefined();
    expect(screen.queryByText('Ctrl + → / N')).toBeNull();
    expect(screen.getByText('Ctrl + ← / P')).toBeDefined();
  });

  it('closes and opens Settings on the Shortcuts tab from the Customize button', () => {
    const onClose = vi.fn();
    const onOpenSettings = vi.fn((event: Event) => (event as CustomEvent<string>).detail);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    render(<KeyboardShortcutsModal isOpen onClose={onClose} loc={loc} />);

    fireEvent.click(screen.getByRole('button', { name: loc.shortcuts.customize }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onOpenSettings.mock.results[0].value).toBe('shortcuts');
    window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
  });
});
