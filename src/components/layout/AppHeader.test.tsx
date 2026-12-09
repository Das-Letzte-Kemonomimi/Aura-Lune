import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AppHeader, type AppHeaderProps } from './AppHeader';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');

function makeProps(overrides: Partial<AppHeaderProps> = {}): AppHeaderProps {
  return {
    appVersion: '2.2.1-dev',
    updateAvailable: false,
    updateTitle: 'Update available: v2.3.0',
    onOpenUpdates: vi.fn(),
    appIconStyle: 'classic',
    activeTab: 'player',
    onSelectTab: vi.fn(),
    trackCount: 10,
    playlistCount: 2,
    language: 'en',
    loc,
    onOpenCommandPalette: vi.fn(),
    isSettingsOpen: false,
    onOpenSettings: vi.fn(),
    ...overrides,
  };
}

describe('AppHeader', () => {
  it('shows the Update pill on the Settings button only when an update is available', () => {
    const { rerender } = render(<AppHeader {...makeProps()} />);
    const settingsButton = screen.getByRole('button', { name: loc.settings.title });
    expect(screen.queryByTestId('settings-update-pill')).toBeNull();
    expect(settingsButton.getAttribute('title')).toBe(loc.settings.title);

    rerender(<AppHeader {...makeProps({ updateAvailable: true })} />);
    const logoUpdateButton = screen.getByRole('button', { name: 'Update available: v2.3.0' });
    expect(logoUpdateButton.textContent).toBe(loc.updates.badge);
    expect(logoUpdateButton.children.length).toBe(0);

    const pill = screen.getByTestId('settings-update-pill');
    expect(settingsButton.contains(pill)).toBe(true);
    expect(pill.textContent).toBe(loc.updates.badge);
    expect(settingsButton.getAttribute('title')).toBe(`${loc.settings.title} — Update available: v2.3.0`);
  });

  it('opens the command palette from the Ctrl K button', () => {
    const props = makeProps();
    render(<AppHeader {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.nav.commandPaletteTitle }));
    expect(props.onOpenCommandPalette).toHaveBeenCalledTimes(1);
  });

  it('opens Settings from the icon button', () => {
    const props = makeProps();
    render(<AppHeader {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.settings.title }));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('switches the main tab from the navigation', () => {
    const props = makeProps();
    render(<AppHeader {...props} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(loc.nav.library) }));
    expect(props.onSelectTab).toHaveBeenCalledWith('library');
  });
});
