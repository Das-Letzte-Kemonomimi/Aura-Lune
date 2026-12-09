// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAppHeaderProps } from './useAppHeaderProps';
import { getTranslations } from '../../i18n';

describe('useAppHeaderProps', () => {
  it('bundles AppHeader props correctly from managers and state', () => {
    const loc = getTranslations('en');
    const mockThemeManager: any = {
      appIconStyle: 'classic',
    };
    const mockModalManager: any = {
      setIsCommandPaletteOpen: vi.fn(),
      isSettingsOpen: false,
      setIsSettingsOpen: vi.fn(),
    };

    const { result } = renderHook(() =>
      useAppHeaderProps({
        appVersion: '1.2.0',
        updateAvailable: false,
        updateTitle: '',
        onOpenUpdates: vi.fn(),
        themeManager: mockThemeManager,
        modalManager: mockModalManager,
        activeTab: 'player',
        setActiveTab: vi.fn(),
        tracks: [],
        playlists: [],
        language: 'en',
        loc,
      })
    );

    expect(result.current.appVersion).toBe('1.2.0');
    expect(result.current.appIconStyle).toBe('classic');
    expect(result.current.trackCount).toBe(0);
    expect(result.current.isSettingsOpen).toBe(false);

    result.current.onOpenSettings();
    expect(mockModalManager.setIsSettingsOpen).toHaveBeenCalledWith(true);

    result.current.onOpenCommandPalette();
    expect(mockModalManager.setIsCommandPaletteOpen).toHaveBeenCalledWith(true);
  });
});
