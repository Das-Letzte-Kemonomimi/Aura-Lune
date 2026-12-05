import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { HIDDEN_NAV_TABS_KEY } from '../../hooks/useNavTabs';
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
