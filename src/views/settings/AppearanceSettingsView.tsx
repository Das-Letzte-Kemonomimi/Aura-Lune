import React, { useId, useState } from 'react';
import { Check, FolderOpen, Minus, Palette, Plus, Trash2, Upload, UploadCloud } from '../../components/ui/icons';
import {
  Badge,
  Button,
  IconButton,
  OptionCard,
  SearchableSelect,
  SegmentedControl,
  SettingRow,
  SettingsGroup,
  SliderRow,
  TextField,
} from '../../components/ui';
import { highlightTones, iconTileTones } from '../../components/ui/tones';
import { type Translations } from '../../i18n';
import { type Theme } from '../../types/theme';
import { cn } from '../../utils/cn';
import { isVideoBackgroundRef } from '../../utils/mediaUrl';
import { ToggleSwitch } from '../../components';
import { navTabs } from '../../components/layout/navTabs';
import { PINNED_NAV_TAB, useNavTabs } from '../../hooks/useNavTabs';
import { useFontSize, useSystemFonts, useUiFont } from '../../hooks/useTypography';
import { FONT_SIZE_DEFAULT, FONT_SIZE_MAX, FONT_SIZE_MIN, clampFontSize } from '../../utils/typography';
import { PlayerBarSettingsGroup } from './PlayerBarSettingsGroup';
import { SettingsPage } from './SettingsPage';
import { ToggleRow } from './ToggleRow';
import { AMBIENCE_OPACITY_MIN, useAmbienceOpacity } from '../../hooks/useAmbienceMode';
import { SURFACE_OPACITY_MIN, usePageWidth, useSurfaceOpacity } from '../../hooks/useThemeManager';

export interface AppearanceSettingsViewProps {
  loc: Translations;
  buttonGlowEnabled: boolean;
  onToggleGlow: () => void;
  uiScale: number;
  onResetScale: () => void;
  onSelectScale: (scale: number) => void;
  themes: Theme[];
  currentTheme?: Theme | null;
  onSelectTheme: (id: string) => void;
  customBgPath: string;
  onCustomBgPathChange: (path: string) => void;
  themeBgImage: string | null;
  isExternalWallpaperDrag?: boolean;
  onPickWallpaperFromDisk: () => void;
  onWallpaperDrop: (e: React.DragEvent) => void;
  onUploadBgImage: () => void;
  onRemoveBgImage: () => void;
  themeOverlay: number;
  onThemeOverlayChange: (val: number) => void;
  themeBlur: number;
  onThemeBlurChange: (val: number) => void;
  appIconStyle: 'lineout' | 'classic';
  onSelectIconStyle: (style: 'lineout' | 'classic') => void;
}

export const AppearanceSettingsView: React.FC<AppearanceSettingsViewProps> = ({
  loc,
  buttonGlowEnabled,
  onToggleGlow,
  uiScale,
  onResetScale,
  onSelectScale,
  themes,
  currentTheme,
  onSelectTheme,
  customBgPath,
  onCustomBgPathChange,
  themeBgImage,
  isExternalWallpaperDrag = false,
  onPickWallpaperFromDisk,
  onWallpaperDrop,
  onUploadBgImage,
  onRemoveBgImage,
  themeOverlay,
  onThemeOverlayChange,
  themeBlur,
  onThemeBlurChange,
  appIconStyle,
  onSelectIconStyle,
}) => {
  const [ambienceOpacity, setAmbienceOpacity] = useAmbienceOpacity();
  const [surfaceOpacity, setSurfaceOpacity] = useSurfaceOpacity();
  const [pageWidth, setPageWidth] = usePageWidth();
  const [fontSize, setFontSize] = useFontSize();
  const [uiFont, setUiFont] = useUiFont();
  const systemFonts = useSystemFonts();
  // The saved family stays listed even if it cannot be found (or fonts cannot be listed).
  const fontFamilies = uiFont && !systemFonts.includes(uiFont) ? [uiFont, ...systemFonts] : systemFonts;
  const fontOptions = [
    { value: '', label: loc.settings.fontDefault },
    ...fontFamilies.map((family) => ({ value: family, label: family })),
  ];
  const [isDraggingWallpaper, setIsDraggingWallpaper] = useState<boolean>(false);
  const { hiddenTabs, setTabVisible } = useNavTabs();
  const id = useId();

  const handleInternalDrop = (e: React.DragEvent) => {
    setIsDraggingWallpaper(false);
    onWallpaperDrop(e);
  };

  const setDragging = (dragging: boolean) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingWallpaper(dragging);
  };

  const scaleOptions = [
    { scale: 1.0, label: loc.settings.uiScale100Label, desc: loc.settings.uiScale100Desc },
    { scale: 1.1, label: loc.settings.uiScale110Label, desc: loc.settings.uiScale110Desc },
    { scale: 1.2, label: loc.settings.uiScale120Label, desc: loc.settings.uiScale120Desc },
    { scale: 1.3, label: loc.settings.uiScale130Label, desc: loc.settings.uiScale130Desc },
  ];
  const selectedScale = scaleOptions.find((item) => Math.abs(uiScale - item.scale) < 0.03);

  const pageWidthOptions = [
    { value: 'centered', label: loc.settings.pageWidthCentered, column: 'w-1/2' },
    { value: 'wide', label: loc.settings.pageWidthWide, column: 'w-full' },
  ] as const;

  const iconStyles = [
    {
      style: 'lineout',
      src: '/icon_lineout.png',
      alt: 'Neon Lineout',
      title: loc.settings.iconStyleLineout,
      desc: loc.settings.iconStyleLineoutDesc,
      tone: 'pink',
    },
    {
      style: 'classic',
      src: '/icon_classic.png',
      alt: 'Classic Anime',
      title: loc.settings.iconStyleClassic,
      desc: loc.settings.iconStyleClassicDesc,
      tone: 'purple',
    },
  ] as const;

  return (
    <SettingsPage title={loc.settings.nav.appearance} icon={<Palette size={22} />} tone="pink">
      {/* Anime theme presets */}
      <SettingsGroup label={loc.settings.themes} description={loc.settings.themesSubtitle}>
        {themes.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(44),1fr))] gap-2 p-3">
            {themes.map((th) => {
              const isActive = currentTheme?.id === th.id;
              const swatches = [
                { label: loc.settings.tokenBg, color: th.tokens.bg_deep, bordered: true },
                { label: loc.settings.tokenCard, color: th.tokens.bg_card, bordered: true },
                { label: loc.settings.tokenPink, color: th.tokens.accent_pink, bordered: false },
                { label: loc.settings.tokenPurple, color: th.tokens.accent_purple, bordered: false },
                { label: loc.settings.tokenCyan, color: th.tokens.accent_cyan, bordered: false },
              ];
              return (
                <OptionCard
                  key={th.id}
                  pressed={isActive}
                  tone="pink"
                  onClick={() => onSelectTheme(th.id)}
                  className={cn(
                    'min-w-0 gap-2 overflow-hidden px-3 py-2.5',
                    isActive && 'shadow-halo shadow-accent-pink/25',
                  )}
                >
                  <span className="flex w-full min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-bold text-fg">{th.name}</span>
                    {isActive && <Badge tone="pink">{loc.settings.themeCurrent}</Badge>}
                  </span>
                  <span className="w-full text-xs leading-snug text-fg-muted">
                    {th.attribution || 'Auralune Theme'}
                  </span>
                  {/* Token colour swatches (runtime theme colours) */}
                  <span className="mt-auto flex items-center gap-1.5 pt-1">
                    {swatches.map((sw) => (
                      <span
                        key={sw.label}
                        title={`${sw.label}: ${sw.color}`}
                        className={cn('size-5 rounded-md', sw.bordered && 'border border-line')}
                        style={{ background: sw.color }}
                      />
                    ))}
                  </span>
                </OptionCard>
              );
            })}
          </div>
        )}
      </SettingsGroup>

      {/* Width of the main views */}
      <SettingsGroup label={loc.settings.pageWidthTitle} description={loc.settings.pageWidthDesc}>
        <div className="grid grid-cols-2 gap-2 p-3">
          {pageWidthOptions.map((opt) => (
            <OptionCard
              key={opt.value}
              pressed={pageWidth === opt.value}
              tone="cyan"
              onClick={() => setPageWidth(opt.value)}
              className="items-stretch gap-2 p-3 aria-pressed:text-fg"
            >
              {/* A miniature window: header bar above the content column */}
              <span aria-hidden="true" className="flex h-16 flex-col gap-1.5 rounded-lg border border-line bg-black/30 p-1.5">
                <span className="h-1.5 w-full shrink-0 rounded-full bg-white/20" />
                <span className={cn('mx-auto flex-1 rounded-md bg-accent-cyan/35', opt.column)} />
              </span>
              <span className="text-center text-sm font-bold">{opt.label}</span>
            </OptionCard>
          ))}
        </div>
      </SettingsGroup>

      <PlayerBarSettingsGroup loc={loc} />

      {/* UI font and text size (spacing and icons stay; UI scale zooms everything) */}
      <SettingsGroup label={loc.settings.textGroupTitle}>
        <SettingRow
          compact
          title={loc.settings.fontTitle}
          description={loc.settings.fontDesc}
          control={
            <SearchableSelect
              aria-label={loc.settings.fontTitle}
              value={uiFont}
              options={fontOptions}
              onChange={setUiFont}
              searchLabel={loc.settings.fontSearch}
              emptyText={loc.settings.fontNoMatch}
              className="w-56"
            />
          }
        />
        <SettingRow
          compact
          title={loc.settings.fontSizeTitle}
          description={loc.settings.fontSizeDesc}
          control={
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setFontSize(FONT_SIZE_DEFAULT)}
                disabled={fontSize === FONT_SIZE_DEFAULT}
              >
                {loc.settings.fontSizeReset}
              </Button>
              <IconButton
                size="sm"
                label={loc.settings.fontSizeDecrease}
                onClick={() => setFontSize((size) => clampFontSize(size - 1))}
                disabled={fontSize <= FONT_SIZE_MIN}
              >
                <Minus size={16} />
              </IconButton>
              <span aria-live="polite" className="min-w-14 text-center font-mono text-sm font-bold text-fg">{fontSize} px</span>
              <IconButton
                size="sm"
                label={loc.settings.fontSizeIncrease}
                onClick={() => setFontSize((size) => clampFontSize(size + 1))}
                disabled={fontSize >= FONT_SIZE_MAX}
              >
                <Plus size={16} />
              </IconButton>
            </div>
          }
        />
      </SettingsGroup>

      <SettingsGroup label={loc.settings.group.interface}>
        {/* UI scale */}
        <SettingRow
          compact
          title={loc.settings.uiScaleLayoutTitle}
          description={loc.settings.uiScaleLayoutDesc}
          control={
            <Button variant="ghost" size="sm" onClick={onResetScale} disabled={uiScale === 1.0}>
              {loc.settings.uiScaleReset}
            </Button>
          }
        >
          <SegmentedControl
            size="sm"
            tone="cyan"
            label={loc.settings.uiScaleLayoutTitle}
            items={scaleOptions.map((item) => ({ value: String(item.scale), label: item.label }))}
            value={selectedScale ? String(selectedScale.scale) : ''}
            onChange={(v) => onSelectScale(Number(v))}
            className="flex-wrap"
          />
          {selectedScale && <p className="mt-1.5 text-xs text-fg-muted">{selectedScale.desc}</p>}
        </SettingRow>

        {/* Entries of the main navigation bar */}
        <SettingRow compact title={loc.settings.navTabsTitle} description={loc.settings.navTabsDesc}>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-2">
            {navTabs(loc).filter((tab) => tab.id !== PINNED_NAV_TAB).map((tab) => (
              <div
                key={tab.id}
                className="flex items-center gap-2 rounded-xl border border-line bg-black/20 px-3 py-2 text-ui font-semibold text-fg [&>svg]:shrink-0"
              >
                {tab.icon}
                <label htmlFor={`${id}-nav-${tab.id}`} className="min-w-0 flex-1 truncate">
                  {tab.label}
                </label>
                <ToggleSwitch
                  id={`${id}-nav-${tab.id}`}
                  label={tab.label}
                  checked={!hiddenTabs.has(tab.id)}
                  onChange={(visible) => setTabVisible(tab.id, visible)}
                />
              </div>
            ))}
          </div>
        </SettingRow>

        {/* Button hover glow */}
        <ToggleRow
          title={loc.settings.buttonHoverGlowTitle}
          description={loc.settings.buttonHoverGlowDesc}
          checked={buttonGlowEnabled}
          onChange={onToggleGlow}
        />

        {/* App icon style (Neon Lineout vs Classic Anime) */}
        <SettingRow compact title={loc.settings.appIconTitle} description={loc.settings.appIconDesc}>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(56),1fr))] gap-2">
            {iconStyles.map((opt) => {
              const isActive = appIconStyle === opt.style;
              return (
                <OptionCard
                  orientation="row"
                  key={opt.style}
                  pressed={isActive}
                  tone={opt.tone}
                  onClick={() => onSelectIconStyle(opt.style)}
                  className="justify-start px-3 py-2.5 aria-pressed:text-fg"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-line bg-black/45">
                    <img src={opt.src} alt={opt.alt} className="size-9 rounded-lg object-contain" />
                  </span>
                  <span className="flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold">{opt.title}</span>
                      {isActive && <Check size={14} stroke={3} />}
                    </span>
                    <span className="mt-0.5 block text-xs leading-snug text-fg-muted">{opt.desc}</span>
                  </span>
                </OptionCard>
              );
            })}
          </div>
        </SettingRow>
      </SettingsGroup>

      {/* Custom anime background */}
      <SettingsGroup label={loc.settings.group.background}>
        <SettingRow compact title={loc.settings.customBgLabel} htmlFor={`${id}-bg`}>
          <div className="flex flex-col gap-3">
            {/* Wallpaper drop zone (also opens the file picker) */}
            <button
              type="button"
              data-wallpaper-dropzone="true"
              onDragOver={setDragging(true)}
              onDragLeave={setDragging(false)}
              onDrop={handleInternalDrop}
              onClick={onPickWallpaperFromDisk}
              className={cn(
                'flex items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-4',
                isDraggingWallpaper || isExternalWallpaperDrag ? highlightTones.pink : 'border-white/20 bg-black/20',
              )}
            >
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full',
                  isDraggingWallpaper || isExternalWallpaperDrag ? iconTileTones.pink : iconTileTones.cyan,
                )}
              >
                <UploadCloud size={20} />
              </span>
              <span className="text-left">
                <span className="block text-ui font-semibold text-fg">{loc.settings.dragDropWallpaper}</span>
                <span className="block text-xs text-fg-secondary">PNG, JPG, WebP • {loc.settings.customBgDropText}</span>
              </span>
            </button>

            <TextField
              id={`${id}-bg`}
              value={customBgPath}
              onChange={(e) => onCustomBgPathChange(e.target.value)}
              placeholder={loc.settings.customBgPlaceholder}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={onPickWallpaperFromDisk} title={loc.settings.chooseWallpaper}>
                <FolderOpen size={16} className="text-accent-cyan" />
                {loc.settings.chooseFile}
              </Button>
              <Button onClick={onUploadBgImage}>
                <Upload size={16} />
                {loc.player.load}
              </Button>
            </div>

            {/* Preview of the wallpaper in use */}
            {themeBgImage && (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-black/20 p-2.5">
                {isVideoBackgroundRef(themeBgImage) ? (
                  <video
                    src={themeBgImage}
                    autoPlay
                    loop
                    muted
                    playsInline
                    className="h-12 w-20 shrink-0 rounded-lg border border-line object-cover"
                  />
                ) : (
                  <div
                    className="h-12 w-20 shrink-0 rounded-lg border border-line bg-cover bg-center"
                    style={{ backgroundImage: `url("${themeBgImage}")` }}
                  />
                )}
                <p className="flex-1 text-ui font-semibold text-fg">{loc.settings.active}</p>
                <Button variant="danger" size="sm" onClick={onRemoveBgImage}>
                  <Trash2 size={14} />
                  {loc.common.remove}
                </Button>
              </div>
            )}
          </div>
        </SettingRow>

        {/* Overlay, ambience and blur sliders */}
        <div className="flex flex-col gap-5 px-4 py-3">
          <SliderRow
            label={loc.settings.themeOpacity}
            tone="cyan"
            min={0}
            max={0.9}
            step={0.05}
            value={themeOverlay}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={onThemeOverlayChange}
          />
          <SliderRow
            label={loc.settings.cardOpacity}
            tone="amber"
            min={SURFACE_OPACITY_MIN}
            max={1}
            step={0.05}
            value={surfaceOpacity}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={setSurfaceOpacity}
          />
          <SliderRow
            label={loc.settings.ambienceOpacity}
            tone="pink"
            min={AMBIENCE_OPACITY_MIN}
            max={1}
            step={0.05}
            value={ambienceOpacity}
            format={(v) => `${Math.round(v * 100)}%`}
            onChange={setAmbienceOpacity}
          />
          <div>
            <SliderRow
              label={loc.settings.themeBlur}
              tone="purple"
              min={0}
              max={30}
              step={1}
              value={themeBlur}
              format={(v) => `${v} px`}
              onChange={onThemeBlurChange}
            />
            <p className="mt-1.5 text-xs text-fg-muted">{loc.settings.blurHelp}</p>
          </div>
        </div>
      </SettingsGroup>
    </SettingsPage>
  );
};
