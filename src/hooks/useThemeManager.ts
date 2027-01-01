import { useEffect, useRef, useState, type DragEvent } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { ListedTheme, Theme } from '../types/theme';
import { setCssColorOpacity } from '../utils/colorOpacity';
import { fmt } from '../utils/fmt';
import { normalizeLocalFilePathInput } from '../utils/mediaUrl';
import { applyTypography, applyUiFont } from '../utils/typography';
import { useAttempt, type Messenger } from './useAttempt';
import { parseOneOf, usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';
import { useThemeFiles } from './useThemeFiles';
import { useFontSize, useUiFont } from './useTypography';
import { useUiScale } from './useUiScale';

export const SURFACE_OPACITY_MIN = 0.1;

/** Scale factor (0.1 to 1) applied to theme surface and card opacity. Persisted across sessions. */
export function useSurfaceOpacity() {
  return usePersistedState<number>('auralune_surface_opacity', 0.7, {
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

type IconStyle = 'lineout' | 'classic';
const iconStyleOf = (saved: string): IconStyle => (saved === 'classic' ? 'classic' : 'lineout');

interface Background {
  image: string | null;
  overlay: number;
  blur: number;
}

const updateBackground = (themeId: string, { image, overlay, blur }: Background) =>
  invoke<Theme>('update_theme_background', {
    themeId,
    backgroundRef: image,
    overlayOpacity: overlay,
    blurRadius: blur,
  });

/** Writes the tokens of a theme into the CSS variables of the same names. */
function applyTokens({ tokens }: Theme, surfaceOpacity: number): void {
  const colors = {
    ...tokens,
    bg_surface: setCssColorOpacity(tokens.bg_surface, surfaceOpacity),
    bg_surface_hover: setCssColorOpacity(tokens.bg_surface_hover, Math.min(1, surfaceOpacity + 0.08)),
    bg_card: setCssColorOpacity(tokens.bg_card, surfaceOpacity),
  };
  for (const [token, color] of Object.entries(colors)) {
    document.documentElement.style.setProperty(`--${token.replaceAll('_', '-')}`, color);
  }
}

function readAsDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error(file.name));
    reader.readAsDataURL(file);
  });
}

/** The look of the app: zoom, fonts, page width, theme, wallpaper and icon. */
export function useThemeManager({ showMessage, loc }: Messenger) {
  const attempt = useAttempt({ showMessage, loc });
  const { columnMaxWidth, ...scale } = useUiScale({ showMessage, loc });
  const [pageWidth] = usePageWidth();
  const [fontSize] = useFontSize();
  useEffect(() => applyTypography(fontSize), [fontSize]);
  const [uiFont] = useUiFont();
  useEffect(() => applyUiFont(uiFont), [uiFont]);

  const [currentTheme, setCurrentTheme] = useState<Theme | null>(null);
  const [themes, setThemes] = useState<ListedTheme[]>([]);
  const [appIconStyle, setAppIconStyle] = useState<IconStyle>('lineout');
  const [surfaceOpacity] = useSurfaceOpacity();
  useEffect(() => {
    if (currentTheme) applyTokens(currentTheme, surfaceOpacity);
  }, [currentTheme, surfaceOpacity]);

  const [background, setBackground] = useState<Background>({ image: null, overlay: 0.4, blur: 8 });
  /** The newest background: several changes can come before React renders one. */
  const backgroundRef = useRef(background);
  const changeBackground = (change: Partial<Background>) => {
    backgroundRef.current = { ...backgroundRef.current, ...change };
    setBackground(backgroundRef.current);
    return backgroundRef.current;
  };

  const showTheme = (theme: Theme) => {
    changeBackground({ image: theme.background_ref, overlay: theme.overlay_opacity, blur: theme.blur_radius });
    setCurrentTheme(theme);
  };

  const loadThemes = useStableCallback(async () => {
    await Promise.all([
      invoke<Theme>('get_active_theme').then(showTheme).catch(logFailure('Error loading the theme')),
      invoke<ListedTheme[]>('list_themes').then(setThemes).catch(logFailure('Error loading the themes')),
      invoke<string>('get_app_icon_style')
        .then((style) => setAppIconStyle(iconStyleOf(style)))
        .catch(logFailure('Error reading app_icon_style')),
    ]);
  });

  // Overlay and blur save themselves once a slider settles.
  const pendingSaveRef = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => Promise<unknown> } | null>(null);
  const cancelPendingSave = useStableCallback(() => {
    clearTimeout(pendingSaveRef.current?.timer);
    pendingSaveRef.current = null;
  });
  useEffect(() => cancelPendingSave, [cancelPendingSave]);
  const flushPendingSave = useStableCallback(async () => {
    const pending = pendingSaveRef.current;
    cancelPendingSave();
    await pending?.save();
  });

  const changeBackgroundSoon = (change: Partial<Background>) => {
    const next = changeBackground(change);
    if (!currentTheme) return;
    cancelPendingSave();
    const save = () =>
      attempt(async () => {
        const updated = await updateBackground(currentTheme.id, next);
        // Not showTheme: a late reply must not move a slider the user is still dragging.
        setCurrentTheme((theme) => (theme?.id === updated.id ? updated : theme));
        setThemes((all) => all.map((theme) => (theme.id === updated.id ? { ...theme, ...updated } : theme)));
      });
    pendingSaveRef.current = { save, timer: setTimeout(() => void flushPendingSave(), BACKGROUND_SAVE_DELAY_MS) };
  };
  const handleThemeOverlayChange = useStableCallback((overlay: number) => changeBackgroundSoon({ overlay }));
  const handleThemeBlurChange = useStableCallback((blur: number) => changeBackgroundSoon({ blur }));

  const handleSelectTheme = useStableCallback(async (themeId: string, options: { quiet?: boolean } = {}) => {
    await attempt(async () => {
      await flushPendingSave();
      const theme = await invoke<Theme>('set_active_theme', { themeId });
      showTheme(theme);
      if (!options.quiet) showMessage(fmt(loc.notifications.themeActivated, theme.name));
    });
  });

  const handleSelectIconStyle = useStableCallback(async (style: IconStyle) => {
    await attempt(async () => {
      const applied = iconStyleOf(await invoke<string>('set_app_icon_style', { style }));
      setAppIconStyle(applied);
      const { iconStyleClassic, iconStyleLineout } = loc.settings;
      const name = applied === 'classic' ? iconStyleClassic : iconStyleLineout;
      showMessage(fmt(loc.notifications.iconStyleChanged, name));
    });
  });

  const [customBgPath, setCustomBgPath] = useState('');

  /** Shows a wallpaper, or none, and saves it with the theme at once. */
  const saveWallpaper = async (image: string | null, message: string) => {
    const next = changeBackground({ image });
    if (!currentTheme) return;
    cancelPendingSave();
    await updateBackground(currentTheme.id, next);
    await loadThemes();
    showMessage(message);
  };

  const applyWallpaperFromPath = useStableCallback(async (rawPath: string) => {
    const filePath = normalizeLocalFilePathInput(rawPath);
    if (!filePath) {
      showMessage(loc.notifications.themeSelectImage, true);
      return;
    }
    setCustomBgPath(filePath);
    await attempt(async () => {
      const image = await invoke<string>('upload_background_image', { filePath });
      await saveWallpaper(image, loc.notifications.themeBgUpdated);
    });
  });
  const handleUploadBgImage = useStableCallback(() => applyWallpaperFromPath(customBgPath));

  const handlePickWallpaperFromDisk = useStableCallback(async () => {
    await attempt(async () => {
      const selected = await invoke<string | null>('pick_image_file');
      if (selected) await applyWallpaperFromPath(selected);
    });
  });

  const handleWallpaperDrop = useStableCallback(async (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const file = e.dataTransfer.files.item(0);
    if (!file) return;
    // WebKitGTK names the file's path; elsewhere only its content can be read.
    if ('path' in file && typeof file.path === 'string' && file.path) {
      await applyWallpaperFromPath(file.path);
      return;
    }
    await attempt(async () => saveWallpaper(await readAsDataUri(file), loc.notifications.themeBgUpdated));
  });

  const handleRemoveBgImage = useStableCallback(async () => {
    if (currentTheme) await attempt(() => saveWallpaper(null, loc.notifications.themeBgRemoved));
  });

  const themeFiles = useThemeFiles({ loc, showMessage, loadThemes, flushPendingSave, cancelPendingSave });

  return {
    ...scale,
    layoutMaxWidth: pageWidth === 'wide' ? '100%' : columnMaxWidth,
    currentTheme,
    themes,
    themeOverlay: background.overlay,
    themeBlur: background.blur,
    themeBgImage: background.image,
    customBgPath,
    setCustomBgPath,
    appIconStyle,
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
    ...themeFiles,
  };
}
