import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Layers,
  ListMusic,
  Mic2,
  Minimize2,
  MoreHorizontal,
  Palette,
  Pin,
  PinOff,
  Sparkles,
  Upload,
  Zap,
} from '../../../components/ui/icons';
import { IconButton, MenuDivider, MenuItem, Popover, SegmentedControl } from '../../../components/ui';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import type { Translations } from '../../../i18n';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { cn } from '../../../utils/cn';
import { KitButton, KitGroup } from '../sections/kit';
import {
  BIG_SCREEN_BACKDROPS,
  type BigScreenAmbientSpectrum,
  type BigScreenBackdropMode,
  type BigScreenSidePanel,
} from './bigScreenModel';
import type { BigScreenDspVibe, BigScreenViewProps } from './bigScreenTypes';

const QUICK_VIBES: readonly {
  id: BigScreenDspVibe;
  label: (t: Translations) => string;
  desc: (t: Translations) => string;
}[] = [
  { id: 'nightcore', label: (t) => t.quickVibes.nightcore, desc: (t) => t.quickVibes.nightcoreDesc },
  { id: 'slowed', label: (t) => t.quickVibes.slowed, desc: (t) => t.quickVibes.slowedDesc },
  { id: 'vocal', label: (t) => t.quickVibes.vocal, desc: (t) => t.quickVibes.vocalDesc },
  { id: 'bass', label: (t) => t.quickVibes.bass, desc: (t) => t.quickVibes.bassDesc },
  { id: 'flat', label: (t) => t.quickVibes.flat, desc: (t) => t.quickVibes.flatDesc },
];

const BACKDROP_NAMES: Record<BigScreenBackdropMode, (t: Translations) => string> = {
  'cover-aura': (t) => t.bigScreen.backdropCoverAura,
  wallpaper: (t) => t.bigScreen.backdropWallpaper,
  void: (t) => t.bigScreen.backdropVoid,
};

const PANELS: readonly {
  id: Exclude<BigScreenSidePanel, 'none'>;
  icon: React.ReactNode;
  label: (t: Translations) => string;
  title: (t: Translations) => string;
}[] = [
  { id: 'lyrics', icon: <Mic2 />, label: (t) => t.nav.lyrics, title: (t) => `${t.nav.lyrics} (L)` },
  { id: 'karaoke', icon: <Sparkles />, label: (t) => t.karaoke.button, title: (t) => `${t.karaoke.buttonTitle} (K)` },
  { id: 'queue', icon: <ListMusic />, label: (t) => t.bigScreen.upNext, title: (t) => `${t.bigScreen.upNext} (Q)` },
];

/** What the bar gives up to stay on one line: the names of the menus, then of the panels. */
const BAR_STEPS = ['', 'menus', 'menus panels'] as const;
const MENU_NAME_CLASS = 'group-data-[trim~=menus]/bar:hidden';
const PANEL_NAME_CLASS = 'group-data-[trim~=panels]/bar:hidden';
const BUTTON_CLASS = 'h-8';

type OpenMenu = 'vibes' | 'look' | 'more' | null;

export type BigScreenHudProps = Pick<
  BigScreenViewProps,
  | 'isRadioStream'
  | 'activeDspVibe'
  | 'visualMode'
  | 'onVisualModeChange'
  | 'onCreateStemProject'
  | 'onMatchCover'
  | 'onUploadCover'
  | 'onApplyDspVibe'
  | 'onClose'
> & {
  showHud: boolean;
  pinHud: boolean;
  onTogglePinHud: () => void;
  t: Translations;
  sidePanel: BigScreenSidePanel;
  onSelectSidePanel: (panel: BigScreenSidePanel) => void;
  backdropMode: BigScreenBackdropMode;
  onSelectBackdropMode: (mode: BigScreenBackdropMode) => void;
  ambienceMode: AmbienceMode;
  ambienceEnabled: boolean;
  onToggleAmbienceEnabled: () => void;
  ambientSpectrum: BigScreenAmbientSpectrum;
  onToggleAmbientSpectrum: () => void;
  onPopoverOpenChange: (open: boolean) => void;
  /** Pointer and focus handlers that keep the controls from fading. */
  chromeHandlers: React.HTMLAttributes<HTMLDivElement>;
};

/** Top bar of the full player: the deck switch, the panels, and the menus for what is rarely needed. */
export const BigScreenHud: React.FC<BigScreenHudProps> = React.memo(({
  isRadioStream = false,
  activeDspVibe = null,
  visualMode,
  onVisualModeChange,
  onCreateStemProject,
  onMatchCover,
  onUploadCover,
  onApplyDspVibe,
  onClose,
  showHud,
  pinHud,
  onTogglePinHud,
  t,
  sidePanel,
  onSelectSidePanel,
  backdropMode,
  onSelectBackdropMode,
  ambienceMode,
  ambienceEnabled,
  onToggleAmbienceEnabled,
  ambientSpectrum,
  onToggleAmbientSpectrum,
  onPopoverOpenChange,
  chromeHandlers,
}) => {
  const [menu, setMenu] = useState<OpenMenu>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const toggleMenu = (id: OpenMenu) => () => setMenu((open) => (open === id ? null : id));
  /** Closes the menu, then acts. */
  const pick = (action: () => void) => () => {
    closeMenu();
    action();
  };
  const menuTrigger = (id: OpenMenu) => ({ 'aria-haspopup': 'menu' as const, 'aria-expanded': menu === id, onClick: toggleMenu(id) });

  const barRef = useRef<HTMLDivElement>(null);
  useTrimToFit(barRef, barRef, BAR_STEPS);

  useEffect(() => {
    onPopoverOpenChange(menu !== null);
  }, [menu, onPopoverOpenChange]);

  const canEditCover = !isRadioStream && Boolean(onMatchCover || onUploadCover);

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t.player.fullScreen}
      {...chromeHandlers}
      className={cn(
        'group/bar relative z-20 flex min-w-0 items-center gap-4 transition-opacity duration-300',
        !showHud && 'pointer-events-none opacity-0',
      )}
    >
      <SegmentedControl
        label={t.player.displayModeLabel}
        size="sm"
        value={visualMode}
        onChange={onVisualModeChange}
        className="shrink-0"
        items={[
          { value: 'cover', label: t.player.displayCover },
          { value: 'turntable', label: t.player.displayVinyl },
          { value: 'tape', label: t.player.displayTape },
          { value: 'vumeter', label: 'VU' },
        ]}
      />

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <KitGroup label={t.player.songTabs}>
          {PANELS.map(({ id, icon, label, title }) => (
            <KitButton
              key={id}
              icon={icon}
              pressed={sidePanel === id}
              aria-label={label(t)}
              title={title(t)}
              onClick={() => onSelectSidePanel(sidePanel === id ? 'none' : id)}
              className={BUTTON_CLASS}
            >
              <span className={PANEL_NAME_CLASS}>{label(t)}</span>
            </KitButton>
          ))}
        </KitGroup>

        <KitGroup label={t.player.more}>
          {onApplyDspVibe && (
            <Popover
              open={menu === 'vibes'}
              onClose={closeMenu}
              align="end"
              label={t.player.vibes}
              trigger={
                <KitButton
                  icon={<Zap />}
                  pressed={activeDspVibe !== null}
                  aria-label={t.player.vibes}
                  title={t.player.vibes}
                  className={BUTTON_CLASS}
                  {...menuTrigger('vibes')}
                >
                  <span className={MENU_NAME_CLASS}>{t.player.vibes}</span>
                </KitButton>
              }
            >
              {QUICK_VIBES.map((v) => (
                <MenuItem
                  key={v.id}
                  selected={activeDspVibe === v.id}
                  title={v.desc(t)}
                  onClick={pick(() => void onApplyDspVibe(v.id))}
                >
                  {v.label(t)}
                </MenuItem>
              ))}
            </Popover>
          )}

          <Popover
            open={menu === 'look'}
            onClose={closeMenu}
            align="end"
            label={t.bigScreen.cinemaSettings}
            trigger={
              <KitButton
                icon={<Palette />}
                aria-label={t.bigScreen.cinemaSettings}
                title={`${t.bigScreen.cinemaSettings} (${t.bigScreen.shortcutsHint})`}
                className={BUTTON_CLASS}
                {...menuTrigger('look')}
              >
                <span className={MENU_NAME_CLASS}>{t.bigScreen.cinemaSettings}</span>
              </KitButton>
            }
          >
            <div className="label-caps px-2.5 py-1">{t.bigScreen.backdrop}</div>
            {BIG_SCREEN_BACKDROPS.map((mode) => (
              <MenuItem key={mode} selected={backdropMode === mode} onClick={pick(() => onSelectBackdropMode(mode))}>
                {BACKDROP_NAMES[mode](t)}
              </MenuItem>
            ))}
            <MenuDivider />
            <MenuItem
              selected={ambienceEnabled && ambienceMode !== 'off'}
              disabled={ambienceMode === 'off'}
              onClick={onToggleAmbienceEnabled}
            >
              {t.bigScreen.ambienceFx}
            </MenuItem>
            <MenuItem selected={ambientSpectrum === 'ribbon'} onClick={onToggleAmbientSpectrum}>
              {t.bigScreen.ambientSpectrum}
            </MenuItem>
          </Popover>

          {(onCreateStemProject || canEditCover) && (
            <Popover
              open={menu === 'more'}
              onClose={closeMenu}
              align="end"
              label={t.player.more}
              trigger={
                <IconButton size="toolbar" label={t.player.more} className="text-fg-secondary" {...menuTrigger('more')}>
                  <MoreHorizontal />
                </IconButton>
              }
            >
              {onCreateStemProject && (
                <MenuItem icon={<Layers size={16} />} onClick={pick(onCreateStemProject)}>
                  {t.bigScreen.createStemProject}
                </MenuItem>
              )}
              {canEditCover && onMatchCover && (
                <MenuItem icon={<Sparkles size={16} />} title={t.covers.matchCoverTitle} onClick={pick(onMatchCover)}>
                  {t.covers.matchCover}
                </MenuItem>
              )}
              {canEditCover && onUploadCover && (
                <MenuItem icon={<Upload size={16} />} onClick={pick(onUploadCover)}>
                  {t.covers.uploadCustomCover}
                </MenuItem>
              )}
            </Popover>
          )}
        </KitGroup>

        <KitGroup label={t.player.fullScreen}>
          <IconButton
            size="toolbar"
            aria-pressed={pinHud}
            label={pinHud ? t.bigScreen.unpinHud : t.bigScreen.pinHud}
            title={`${pinHud ? t.bigScreen.unpinHud : t.bigScreen.pinHud} (H)`}
            onClick={onTogglePinHud}
            className={pinHud ? 'bg-accent-cyan/25 text-lit-cyan' : 'text-fg-secondary'}
          >
            {pinHud ? <Pin /> : <PinOff />}
          </IconButton>
          <IconButton
            size="toolbar"
            label={`${t.common.close} (Esc)`}
            title={`${t.common.close} (Esc / F11)`}
            onClick={onClose}
            className="text-fg-secondary"
          >
            <Minimize2 />
          </IconButton>
        </KitGroup>
      </div>
    </div>
  );
});

BigScreenHud.displayName = 'BigScreenHud';
