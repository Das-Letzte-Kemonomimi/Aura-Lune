import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { BACKGROUND_SAVE_DELAY_MS, usePageWidth, useThemeManager } from './useThemeManager';
import { getTranslations } from '../i18n';
import type { Theme } from '../types/theme';
import { invokeMock } from '../test/ipcMock';


describe('useThemeManager hook', () => {
  const loc = getTranslations('en');
  const showMessage = vi.fn();

  const sampleTheme: Theme = {
    id: 'cyberpunk_neon',
    name: 'Cyberpunk Neon',
    schema_version: 1,
    tokens: {
      bg_deep: '#0a0a12',
      bg_surface: '#161626',
      bg_surface_hover: '#222238',
      bg_card: '#1c1c30',
      border_subtle: '#2a2a44',
      border_accent: '#ff0055',
      accent_pink: '#ff007f',
      accent_purple: '#8a2be2',
      accent_cyan: '#00ffff',
      accent_green: '#00ff7f',
      accent_amber: '#ffbf00',
      text_primary: '#ffffff',
      text_secondary: '#b0b0cc',
      text_muted: '#707088',
      text_on_accent: '#ffffff',
      shadow_glow: 'rgba(255, 0, 127, 0.4)',
      shadow_card: 'rgba(0, 0, 0, 0.6)',
    },
    background_ref: null,
    overlay_opacity: 0.5,
    blur_radius: 25,
    attribution: 'Tester',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('initializes with default UI scale and theme state', () => {
    const { result } = renderHook(() => useThemeManager({ showMessage, loc }));
    expect(result.current.uiScale).toBe(1.0);
    expect(result.current.currentTheme).toBeNull();
    expect(result.current.themes).toEqual([]);
    expect(result.current.themeOverlay).toBe(0.4);
    expect(result.current.themeBlur).toBe(8.0);
    expect(result.current.appIconStyle).toBe('lineout');
  });

  it('cycles UI scale through increase, decrease, and reset', () => {
    const { result } = renderHook(() => useThemeManager({ showMessage, loc }));

    act(() => {
      result.current.handleIncreaseScale();
    });
    expect(result.current.uiScale).toBe(1.10);

    act(() => {
      result.current.handleDecreaseScale();
    });
    expect(result.current.uiScale).toBe(1.0);

    act(() => {
      result.current.handleSelectScale(1.30);
    });
    expect(result.current.uiScale).toBe(1.30);
    expect(result.current.layoutMaxWidth).toBe('min(2350px, 98.5vw)');

    act(() => {
      result.current.handleResetScale();
    });
    expect(result.current.uiScale).toBe(1.0);
    expect(result.current.layoutMaxWidth).toBe('min(1500px, 95vw)');
  });

  it('lifts the width cap in the wide layout', () => {
    const { result } = renderHook(() => ({
      theme: useThemeManager({ showMessage, loc }),
      width: usePageWidth(),
    }));

    act(() => {
      result.current.width[1]('wide');
    });
    expect(result.current.theme.layoutMaxWidth).toBe('100%');

    act(() => {
      result.current.width[1]('centered');
    });
    expect(result.current.theme.layoutMaxWidth).not.toBe('100%');
  });

  it('updates DOM properties when applyThemeToDom is called', () => {
    const { result } = renderHook(() => useThemeManager({ showMessage, loc }));

    act(() => {
      result.current.applyThemeToDom(sampleTheme);
    });

    expect(result.current.currentTheme?.id).toBe('cyberpunk_neon');
    expect(document.documentElement.style.getPropertyValue('--accent-pink')).toBe('#ff007f');
    expect(document.documentElement.style.getPropertyValue('--text-on-accent')).toBe('#ffffff');
    expect(result.current.themeOverlay).toBe(0.5);
    expect(result.current.themeBlur).toBe(25);
  });

  it('saves overlay and blur once the sliders settle', async () => {
    vi.useFakeTimers();
    invokeMock.mockResolvedValue({ ...sampleTheme, overlay_opacity: 0.7, blur_radius: 12 });
    const { result } = renderHook(() => useThemeManager({ showMessage, loc }));
    act(() => result.current.applyThemeToDom(sampleTheme));

    act(() => result.current.handleThemeOverlayChange(0.7));
    act(() => result.current.handleThemeBlurChange(12));
    expect(invokeMock).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(BACKGROUND_SAVE_DELAY_MS));

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('update_theme_background', {
      themeId: sampleTheme.id,
      backgroundRef: null,
      overlayOpacity: 0.7,
      blurRadius: 12,
    });
    vi.useRealTimers();
  });

  it('uploads normalized wallpaper paths and keeps updated background_ref during later slider saves', async () => {
    vi.useFakeTimers();
    const storedUrl = 'auralune-media://localhost/bg/abc123.png';
    const updatedTheme = { ...sampleTheme, background_ref: storedUrl };
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'upload_background_image') return Promise.resolve(storedUrl);
      if (cmd === 'update_theme_background') return Promise.resolve(updatedTheme);
      if (cmd === 'get_active_theme') return Promise.resolve(updatedTheme);
      if (cmd === 'list_themes') return Promise.resolve([updatedTheme]);
      if (cmd === 'get_app_icon_style') return Promise.resolve('lineout');
      return Promise.resolve(null);
    });

    const { result } = renderHook(() => useThemeManager({ showMessage, loc }));
    act(() => result.current.applyThemeToDom(sampleTheme));

    await act(async () => {
      await result.current.applyWallpaperFromPath('file:///home/user/Anime%20BG.png');
    });

    expect(invokeMock).toHaveBeenCalledWith('upload_background_image', {
      filePath: '/home/user/Anime BG.png',
    });
    expect(result.current.themeBgImage).toBe(storedUrl);

    act(() => result.current.handleThemeBlurChange(14));
    await act(() => vi.advanceTimersByTimeAsync(BACKGROUND_SAVE_DELAY_MS));
    expect(invokeMock).toHaveBeenCalledWith('update_theme_background', {
      themeId: sampleTheme.id,
      backgroundRef: storedUrl,
      overlayOpacity: 0.5,
      blurRadius: 14,
    });
    vi.useRealTimers();
  });
});
