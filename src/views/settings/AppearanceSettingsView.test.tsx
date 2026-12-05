import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { HIDDEN_NAV_TABS_KEY } from '../../hooks/useNavTabs';
import { PAGE_WIDTH_KEY } from '../../hooks/useThemeManager';
import { AppearanceSettingsView, type AppearanceSettingsViewProps } from './AppearanceSettingsView';

const loc = getTranslations('en');

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const props: AppearanceSettingsViewProps = {
  loc,
  buttonGlowEnabled: true,
  onToggleGlow: vi.fn(),
  uiScale: 1,
  onResetScale: vi.fn(),
  onSelectScale: vi.fn(),
  themes: [],
  onSelectTheme: vi.fn(),
  customBgPath: '',
  onCustomBgPathChange: vi.fn(),
  themeBgImage: null,
  onPickWallpaperFromDisk: vi.fn(),
  onWallpaperDrop: vi.fn(),
  onUploadBgImage: vi.fn(),
  onRemoveBgImage: vi.fn(),
  onSaveBackgroundSettings: vi.fn(),
  themeOverlay: 0.4,
  onThemeOverlayChange: vi.fn(),
  themeBlur: 8,
  onThemeBlurChange: vi.fn(),
  appIconStyle: 'classic',
  onSelectIconStyle: vi.fn(),
};

describe('AppearanceSettingsView navigation entries', () => {
  it('stores a switched-off view', () => {
    render(<AppearanceSettingsView {...props} />);

    fireEvent.click(screen.getByRole('switch', { name: loc.nav.radio }));
    expect(localStorage.getItem(HIDDEN_NAV_TABS_KEY)).toBe('radio');
  });
});

describe('AppearanceSettingsView page width', () => {
  it('starts centred and stores the picked width', () => {
    render(<AppearanceSettingsView {...props} />);
    const centred = screen.getByRole('button', { name: loc.settings.pageWidthCentered });
    const wide = screen.getByRole('button', { name: loc.settings.pageWidthWide });
    expect(centred.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(wide);
    expect(wide.getAttribute('aria-pressed')).toBe('true');
    expect(localStorage.getItem(PAGE_WIDTH_KEY)).toBe('wide');
  });
});
