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
  it('shows a single Update button when an update is available and mentions it in the Settings tooltip', () => {
    const props = makeProps();
    const { rerender } = render(<AppHeader {...props} />);
    const settingsButton = screen.getByRole('button', { name: loc.settings.title });
    expect(screen.queryByRole('button', { name: 'Update available: v2.3.0' })).toBeNull();
    expect(settingsButton.getAttribute('title')).toBe(loc.settings.title);

    rerender(<AppHeader {...makeProps({ updateAvailable: true, onOpenUpdates: props.onOpenUpdates })} />);
    const logoUpdateButton = screen.getByRole('button', { name: 'Update available: v2.3.0' });
    expect(logoUpdateButton.textContent).toBe(loc.updates.badge);
    expect(logoUpdateButton.children.length).toBe(0);
    fireEvent.click(logoUpdateButton);
    expect(props.onOpenUpdates).toHaveBeenCalledTimes(1);

    expect(screen.queryByTestId('settings-update-pill')).toBeNull();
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
