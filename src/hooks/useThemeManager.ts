import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Theme } from '../types/theme';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { setCssColorOpacity } from '../utils/colorOpacity';
import { normalizeLocalFilePathInput } from '../utils/mediaUrl';
import { applyTypography, applyUiFont } from '../utils/typography';
import { useFontSize, useUiFont } from './useTypography';
import { parseOneOf, usePersistedState } from './usePersistedState';

export const SURFACE_OPACITY_KEY = 'auralune_surface_opacity';
export const SURFACE_OPACITY_DEFAULT = 0.7;
export const SURFACE_OPACITY_MIN = 0.1;

/** Scale factor (0.1 to 1) applied to theme surface and card opacity. Persisted across sessions. */
export function useSurfaceOpacity() {
  return usePersistedState<number>(SURFACE_OPACITY_KEY, SURFACE_OPACITY_DEFAULT, {
    parse: (raw) => {
      const value = Number(raw);
      return Number.isFinite(value) ? Math.min(1, Math.max(SURFACE_OPACITY_MIN, value)) : undefined;
    },
  });
}

export const PAGE_WIDTH_KEY = 'auralune_page_width';
const PAGE_WIDTHS = ['centered', 'wide'] as const;
export type PageWidth = (typeof PAGE_WIDTHS)[number];

/** Width of the main views: a centred column, or all the free space. Persisted across sessions. */
export function usePageWidth() {
  return usePersistedState<PageWidth>(PAGE_WIDTH_KEY, 'centered', { parse: parseOneOf(PAGE_WIDTHS) });
}

/** Quiet time after the last slider change before the background settings are written. */
export const BACKGROUND_SAVE_DELAY_MS = 400;

export interface UseThemeManagerOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useThemeManager({ showMessage, loc }: UseThemeManagerOptions) {
  // 1. UI Scaling & Layout Max Width
  const [uiScale, setUiScale] = usePersistedState<number>('auralune_ui_scale', 1.0, {
    parse: (raw) => {
      const parsed = parseFloat(raw);
      return Number.isFinite(parsed) && parsed >= 0.85 && parsed <= 1.45 ? parsed : undefined;
    },
  });

  useEffect(() => {
    try {
      document.documentElement.style.zoom = String(uiScale);
    } catch (e: unknown) {
      console.warn('UI scale application error:', errorMessage(e));
    }
  }, [uiScale]);

  const [fontSize] = useFontSize();
  useEffect(() => {
    applyTypography(fontSize);
  }, [fontSize]);
  const [uiFont] = useUiFont();
  useEffect(() => {
    applyUiFont(uiFont);
  }, [uiFont]);

  const [pageWidth] = usePageWidth();
  const layoutMaxWidth = useMemo(() => {
    if (pageWidth === 'wide') return '100%';
    if (uiScale >= 1.28) return 'min(2350px, 98.5vw)';
    if (uiScale >= 1.18) return 'min(2050px, 98vw)';
    if (uiScale >= 1.08) return 'min(1780px, 96.5vw)';
    return 'min(1500px, 95vw)';
  }, [pageWidth, uiScale]);

  const handleSelectScale = useCallback((scale: number) => {
    setUiScale(scale);
    const label =
      scale >= 1.28
        ? loc.notifications.scale130
        : scale >= 1.18
          ? loc.notifications.scale120
          : scale >= 1.08
            ? loc.notifications.scale110
            : loc.notifications.scale100;
    showMessage(fmt(loc.notifications.scaleLabel, label));
  }, [loc.notifications.scale100, loc.notifications.scale110, loc.notifications.scale120, loc.notifications.scale130, loc.notifications.scaleLabel, setUiScale, showMessage]);

  const handleIncreaseScale = useCallback(() => {
    let next: number;
    if (uiScale < 1.08) next = 1.10;
    else if (uiScale < 1.18) next = 1.20;
    else if (uiScale < 1.28) next = 1.30;
    else next = 1.0;
    setUiScale(next);
    const label =
      next >= 1.28
        ? loc.notifications.scale130
        : next >= 1.18
          ? loc.notifications.scale120
          : next >= 1.08
            ? loc.notifications.scale110
            : loc.notifications.scale100;
    showMessage(fmt(loc.notifications.scaleLabel, label));
  }, [loc.notifications.scale100, loc.notifications.scale110, loc.notifications.scale120, loc.notifications.scale130, loc.notifications.scaleLabel, setUiScale, showMessage, uiScale]);

  const handleDecreaseScale = useCallback(() => {
    let next: number;
    if (uiScale > 1.25) next = 1.20;
    else if (uiScale > 1.15) next = 1.10;
    else next = 1.0;
    setUiScale(next);
    const label =
      next >= 1.18
        ? loc.notifications.scale120
        : next >= 1.08
          ? loc.notifications.scale110
          : loc.notifications.scale100;
    showMessage(fmt(loc.notifications.scaleLabel, label));
  }, [loc.notifications.scale100, loc.notifications.scale110, loc.notifications.scale120, loc.notifications.scaleLabel, setUiScale, showMessage, uiScale]);

  const handleResetScale = useCallback(() => {
    handleSelectScale(1.0);
  }, [handleSelectScale]);

  // 2. Theme State & Styling
  const [currentTheme, setCurrentTheme] = useState<Theme | null>(null);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [themeOverlay, setThemeOverlay] = useState<number>(0.4);
  const [themeBlur, setThemeBlur] = useState<number>(8.0);
  const [themeBgImage, setThemeBgImage] = useState<string | null>(null);
  const [customBgPath, setCustomBgPath] = useState('');
  const [appIconStyle, setAppIconStyle] = useState<'lineout' | 'classic'>('lineout');
  const [jsonExportContent, setJsonExportContent] = useState('');
  const [jsonImportContent, setJsonImportContent] = useState('');
  const [surfaceOpacity] = useSurfaceOpacity();

  const applySurfaceTokens = useCallback((theme: Theme, opacity: number) => {
    const root = document.documentElement;
    const t = theme.tokens;
    root.style.setProperty('--bg-surface', setCssColorOpacity(t.bg_surface, opacity));
    root.style.setProperty('--bg-surface-hover', setCssColorOpacity(t.bg_surface_hover, Math.min(1, opacity + 0.08)));
    root.style.setProperty('--bg-card', setCssColorOpacity(t.bg_card, opacity));
  }, []);

  useEffect(() => {
    if (currentTheme) {
      applySurfaceTokens(currentTheme, surfaceOpacity);
    }
  }, [applySurfaceTokens, currentTheme, surfaceOpacity]);

  const applyThemeToDom = useCallback((theme: Theme | null) => {
    if (!theme) return;
    const root = document.documentElement;
    const t = theme.tokens;
    root.style.setProperty('--bg-deep', t.bg_deep);
    applySurfaceTokens(theme, surfaceOpacity);
    root.style.setProperty('--border-subtle', t.border_subtle);
    root.style.setProperty('--border-accent', t.border_accent);
    root.style.setProperty('--accent-pink', t.accent_pink);
    root.style.setProperty('--accent-purple', t.accent_purple);
    root.style.setProperty('--accent-cyan', t.accent_cyan);
    root.style.setProperty('--accent-green', t.accent_green);
    root.style.setProperty('--accent-amber', t.accent_amber);
    root.style.setProperty('--text-primary', t.text_primary);
    root.style.setProperty('--text-secondary', t.text_secondary);
    root.style.setProperty('--text-muted', t.text_muted);
    root.style.setProperty('--text-on-accent', t.text_on_accent);
    root.style.setProperty('--shadow-glow', t.shadow_glow);
    root.style.setProperty('--shadow-card', t.shadow_card);

    overlayRef.current = theme.overlay_opacity;
    blurRef.current = theme.blur_radius;
    bgImageRef.current = theme.background_ref;
    setThemeOverlay(theme.overlay_opacity);
    setThemeBlur(theme.blur_radius);
    setThemeBgImage(theme.background_ref);
    setCurrentTheme(theme);
  }, [applySurfaceTokens, surfaceOpacity]);

  const loadThemes = useCallback(async () => {
    try {
      const active = await invoke<Theme>('get_active_theme');
      applyThemeToDom(active);
      const all = await invoke<Theme[]>('list_themes');
      setThemes(all);
      invoke<string>('get_app_icon_style')
        .then((st) => setAppIconStyle(st === 'classic' ? 'classic' : 'lineout'))
        .catch((err: unknown) => console.warn('Error reading app_icon_style:', errorMessage(err)));
    } catch (e: unknown) {
      console.warn('Error loading themes:', errorMessage(e));
    }
  }, [applyThemeToDom]);

  // Overlay and blur save themselves once a slider settles.
  const pendingSaveRef = useRef<{ timer: number; save: () => Promise<void> } | null>(null);
  const overlayRef = useRef(themeOverlay);
  const blurRef = useRef(themeBlur);
  const bgImageRef = useRef(themeBgImage);
  useEffect(() => {
    overlayRef.current = themeOverlay;
  }, [themeOverlay]);
  useEffect(() => {
    blurRef.current = themeBlur;
  }, [themeBlur]);
  useEffect(() => {
    bgImageRef.current = themeBgImage;
  }, [themeBgImage]);

  const cancelPendingSave = useCallback(() => {
    if (!pendingSaveRef.current) return;
    window.clearTimeout(pendingSaveRef.current.timer);
    pendingSaveRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingSave();
    };
  }, [cancelPendingSave]);

  const flushPendingSave = useCallback(async () => {
    const pending = pendingSaveRef.current;
    if (!pending) return;
    cancelPendingSave();
    await pending.save();
  }, [cancelPendingSave]);

  const scheduleBackgroundSave = useCallback((overlayOpacity: number, blurRadius: number) => {
    if (!currentTheme) return;
    cancelPendingSave();
    const themeId = currentTheme.id;
    const save = async () => {
      try {
        const updated = await invoke<Theme>('update_theme_background', {
          themeId,
          backgroundRef: bgImageRef.current,
          overlayOpacity,
          blurRadius,
        });
        // Not applyThemeToDom: a late reply must not move a slider the user is still dragging.
        setCurrentTheme((theme) => (theme?.id === updated.id ? updated : theme));
        setThemes((all) => all.map((theme) => (theme.id === updated.id ? updated : theme)));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    };
    const timer = window.setTimeout(() => void flushPendingSave(), BACKGROUND_SAVE_DELAY_MS);
    pendingSaveRef.current = { timer, save };
  }, [cancelPendingSave, currentTheme, flushPendingSave, loc.common.errorPrefix, showMessage]);

  const handleThemeOverlayChange = useCallback((value: number) => {
    overlayRef.current = value;
    setThemeOverlay(value);
    scheduleBackgroundSave(value, blurRef.current);
  }, [scheduleBackgroundSave]);

  const handleThemeBlurChange = useCallback((value: number) => {
    blurRef.current = value;
    setThemeBlur(value);
    scheduleBackgroundSave(overlayRef.current, value);
  }, [scheduleBackgroundSave]);

  const handleSelectTheme = useCallback(async (themeId: string, { quiet = false }: { quiet?: boolean } = {}) => {
    try {
      await flushPendingSave();
      const th = await invoke<Theme>('set_active_theme', { themeId });
      applyThemeToDom(th);
      if (!quiet) showMessage(fmt(loc.notifications.themeActivated, th.name));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [applyThemeToDom, flushPendingSave, loc.common.errorPrefix, loc.notifications.themeActivated, showMessage]);

  const handleSelectIconStyle = useCallback(async (style: 'lineout' | 'classic') => {
    try {
      const applied = await invoke<string>('set_app_icon_style', { style });
      const clean = applied === 'classic' ? 'classic' : 'lineout';
      setAppIconStyle(clean);
      showMessage(
        fmt(loc.notifications.iconStyleChanged, clean === 'classic' ? loc.settings.iconStyleClassic : loc.settings.iconStyleLineout)
      );
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.iconStyleChanged, loc.settings.iconStyleClassic, loc.settings.iconStyleLineout, showMessage]);

  const applyWallpaperFromPath = useCallback(async (filePath: string) => {
    try {
      const normalizedPath = normalizeLocalFilePathInput(filePath);
      if (!normalizedPath) {
        showMessage(loc.notifications.themeSelectImage, true);
        return;
      }
      setCustomBgPath(normalizedPath);
      const dataUri = await invoke<string>('upload_background_image', { filePath: normalizedPath });
      bgImageRef.current = dataUri;
      setThemeBgImage(dataUri);
      if (currentTheme) {
        cancelPendingSave();
        const updated = await invoke<Theme>('update_theme_background', {
          themeId: currentTheme.id,
          backgroundRef: dataUri,
          overlayOpacity: overlayRef.current,
          blurRadius: blurRef.current,
        });
        applyThemeToDom(updated);
        await loadThemes();
        showMessage(loc.notifications.themeBgUpdated);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [applyThemeToDom, cancelPendingSave, currentTheme, loadThemes, loc.common.errorPrefix, loc.notifications.themeBgUpdated, loc.notifications.themeSelectImage, showMessage]);

  const handlePickWallpaperFromDisk = useCallback(async () => {
    try {
      const selected = await invoke<string | null>('pick_image_file');
      if (selected) {
        await applyWallpaperFromPath(selected);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [applyWallpaperFromPath, loc.common.errorPrefix, showMessage]);

  const handleWallpaperDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      const pathVal = (file as unknown as { path?: string }).path;
      if (pathVal && typeof pathVal === 'string') {
        await applyWallpaperFromPath(pathVal);
        return;
      }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const dataUri = reader.result as string;
          bgImageRef.current = dataUri;
          setThemeBgImage(dataUri);
          if (currentTheme) {
            cancelPendingSave();
            const updated = await invoke<Theme>('update_theme_background', {
              themeId: currentTheme.id,
              backgroundRef: dataUri,
              overlayOpacity: overlayRef.current,
              blurRadius: blurRef.current,
            });
            applyThemeToDom(updated);
            await loadThemes();
            showMessage(loc.notifications.themeBgUpdated);
          }
        } catch (err: unknown) {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(err)}`, true);
        }
      };
      reader.readAsDataURL(file);
    }
  }, [applyThemeToDom, applyWallpaperFromPath, cancelPendingSave, currentTheme, loadThemes, loc.common.errorPrefix, loc.notifications.themeBgUpdated, showMessage]);

  const handleUploadBgImage = useCallback(async () => {
    if (!customBgPath.trim()) {
      showMessage(loc.notifications.themeSelectImage, true);
      return;
    }
    await applyWallpaperFromPath(customBgPath);
  }, [applyWallpaperFromPath, customBgPath, loc.notifications.themeSelectImage, showMessage]);

  const handleRemoveBgImage = useCallback(async () => {
    if (!currentTheme) return;
    try {
      bgImageRef.current = null;
      setThemeBgImage(null);
      cancelPendingSave();
      const updated = await invoke<Theme>('update_theme_background', {
        themeId: currentTheme.id,
        backgroundRef: null,
        overlayOpacity: overlayRef.current,
        blurRadius: blurRef.current,
      });
      applyThemeToDom(updated);
      await loadThemes();
      showMessage(loc.notifications.themeBgRemoved);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [applyThemeToDom, cancelPendingSave, currentTheme, loadThemes, loc.common.errorPrefix, loc.notifications.themeBgRemoved, showMessage]);

  const handleExportTheme = useCallback(async () => {
    if (!currentTheme) return;
    try {
      const json = await invoke<string>('export_theme_json', { themeId: currentTheme.id });
      setJsonExportContent(json);
      showMessage(fmt(loc.notifications.themeJsonExported, currentTheme.name));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [currentTheme, loc.common.errorPrefix, loc.notifications.themeJsonExported, showMessage]);

  const handleImportTheme = useCallback(async () => {
    if (!jsonImportContent.trim()) {
      showMessage(loc.notifications.themeJsonPaste, true);
      return;
    }
    try {
      const imported = await invoke<Theme>('import_theme_json', { jsonContent: jsonImportContent.trim() });
      applyThemeToDom(imported);
      await loadThemes();
      setJsonImportContent('');
      showMessage(fmt(loc.notifications.themeImported, imported.name));
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [applyThemeToDom, jsonImportContent, loadThemes, loc.common.errorPrefix, loc.notifications.themeImported, loc.notifications.themeJsonPaste, showMessage]);

  return {
    uiScale,
    setUiScale,
    layoutMaxWidth,
    handleSelectScale,
    handleIncreaseScale,
    handleDecreaseScale,
    handleResetScale,
    currentTheme,
    setCurrentTheme,
    themes,
    setThemes,
    themeOverlay,
    setThemeOverlay,
    themeBlur,
    setThemeBlur,
    themeBgImage,
    setThemeBgImage,
    customBgPath,
    setCustomBgPath,
    appIconStyle,
    setAppIconStyle,
    jsonExportContent,
    setJsonExportContent,
    jsonImportContent,
    setJsonImportContent,
    applyThemeToDom,
    loadThemes,
    handleSelectTheme,
    handleSelectIconStyle,
    applyWallpaperFromPath,
    handlePickWallpaperFromDisk,
    handleWallpaperDrop,
    handleUploadBgImage,
    handleRemoveBgImage,
    handleThemeOverlayChange,
    handleThemeBlurChange,
    handleExportTheme,
    handleImportTheme,
  };
}
