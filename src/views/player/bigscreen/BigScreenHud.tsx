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
  Zap,
} from '../../../components/ui/icons';
import { IconButton, MenuDivider, MenuItem, Popover, SegmentedControl } from '../../../components/ui';
import { useTrimToFit } from '../../../hooks/useTrimToFit';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { CoverMenuItems, type CoverMenuItemsProps } from '../sections/CoverMenuItems';
import { KitButton, KitGroup } from '../sections/kit';
import { vibeItems, visualModeItems } from '../sections/playerDisplayModel';
import { BIG_SCREEN_BACKDROPS, type BigScreenBackdropMode, type BigScreenSidePanel } from './bigScreenModel';
import type { BigScreenViewProps } from './bigScreenTypes';
import type { BigScreenLook } from './useBigScreenLook';
import type { HudHold } from './useHudVisibility';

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

type BigScreenHudProps = CoverMenuItemsProps &
  Pick<
    BigScreenViewProps,
    | 'activeDspVibe'
    | 'handleApplyDspVibe'
    | 'nowPlayingVisualMode'
    | 'handleSelectNowPlayingVisualMode'
    | 'handleOpenCreateStemProject'
    | 'ambienceMode'
    | 'onClose'
  > & {
    look: BigScreenLook;
    showHud: boolean;
    canEditCover: boolean;
    onHold: (reason: HudHold, active: boolean) => void;
    /** Pointer and focus handlers that keep the controls from fading. */
    chromeHandlers: React.HTMLAttributes<HTMLDivElement>;
  };

/** Top bar of the full player: the deck switch, the panels, and the menus for what is rarely needed. */
export const BigScreenHud: React.FC<BigScreenHudProps> = React.memo((props) => {
  const { loc, look, activeDspVibe, ambienceMode, canEditCover, chromeHandlers, onClose, onHold, showHud } = props;
  const { backdropMode, pinHud, sidePanel } = look;
  const [menu, setMenu] = useState<OpenMenu>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuTrigger = (id: OpenMenu) => ({
    'aria-haspopup': 'menu' as const,
    'aria-expanded': menu === id,
    onClick: () => setMenu(menu === id ? null : id),
  });
  const pinLabel = pinHud ? loc.bigScreen.unpinHud : loc.bigScreen.pinHud;

  const barRef = useRef<HTMLDivElement>(null);
  useTrimToFit(barRef, barRef, BAR_STEPS);

  useEffect(() => onHold('menu', menu !== null), [menu, onHold]);

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={loc.player.fullScreen}
      {...chromeHandlers}
      className={cn(
        'group/bar relative z-20 flex min-w-0 items-center gap-4 transition-opacity duration-slow',
        !showHud && 'pointer-events-none opacity-0',
      )}
    >
      <SegmentedControl
        label={loc.player.displayModeLabel}
        size="sm"
        value={props.nowPlayingVisualMode}
        onChange={props.handleSelectNowPlayingVisualMode}
        className="shrink-0"
        items={visualModeItems(loc)}
      />

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <KitGroup label={loc.player.songTabs}>
          {PANELS.map(({ id, icon, label, title }) => (
            <KitButton
              key={id}
              icon={icon}
              tone="purple"
              pressed={sidePanel === id}
              aria-label={label(loc)}
              title={title(loc)}
              onClick={() => look.togglePanel(id)}
              className={BUTTON_CLASS}
            >
              <span className={PANEL_NAME_CLASS}>{label(loc)}</span>
            </KitButton>
          ))}
        </KitGroup>

        <KitGroup label={loc.player.more}>
          <Popover
            open={menu === 'vibes'}
            onClose={closeMenu}
            closeOnSelect
            align="end"
            label={loc.player.vibes}
            trigger={
              <KitButton
                icon={<Zap />}
                pressed={activeDspVibe !== null}
                aria-label={loc.player.vibes}
                title={loc.player.vibes}
                className={BUTTON_CLASS}
                {...menuTrigger('vibes')}
              >
                <span className={MENU_NAME_CLASS}>{loc.player.vibes}</span>
              </KitButton>
            }
          >
            {vibeItems(loc).map(({ id, icon: Icon, label, desc }) => (
              <MenuItem key={id} icon={<Icon />} selected={activeDspVibe === id} title={desc} onClick={() => void props.handleApplyDspVibe(id)}>
                {label}
              </MenuItem>
            ))}
          </Popover>

          <Popover
            open={menu === 'look'}
            onClose={closeMenu}
            align="end"
            label={loc.bigScreen.cinemaSettings}
            trigger={
              <KitButton
                icon={<Palette />}
                aria-label={loc.bigScreen.cinemaSettings}
                title={`${loc.bigScreen.cinemaSettings} (${loc.bigScreen.shortcutsHint})`}
                className={BUTTON_CLASS}
                {...menuTrigger('look')}
              >
                <span className={MENU_NAME_CLASS}>{loc.bigScreen.cinemaSettings}</span>
              </KitButton>
            }
          >
            <div className="label-caps px-2.5 py-1">{loc.bigScreen.backdrop}</div>
            {BIG_SCREEN_BACKDROPS.map((mode) => (
              <MenuItem
                key={mode}
                selected={backdropMode === mode}
                onClick={() => {
                  closeMenu();
                  look.setBackdropMode(mode);
                }}
              >
                {BACKDROP_NAMES[mode](loc)}
              </MenuItem>
            ))}
            <MenuDivider />
            <MenuItem
              selected={look.ambienceEnabled && ambienceMode !== 'off'}
              disabled={ambienceMode === 'off'}
              onClick={() => look.setAmbienceEnabled(!look.ambienceEnabled)}
            >
              {loc.bigScreen.ambienceFx}
            </MenuItem>
            <MenuItem
              selected={look.ambientSpectrum === 'ribbon'}
              onClick={() => look.setAmbientSpectrum(look.ambientSpectrum === 'ribbon' ? 'off' : 'ribbon')}
            >
              {loc.bigScreen.ambientSpectrum}
            </MenuItem>
          </Popover>

          <Popover
            open={menu === 'more'}
            onClose={closeMenu}
            closeOnSelect
            align="end"
            label={loc.player.more}
            trigger={
              <IconButton size="toolbar" label={loc.player.more} className="text-fg-secondary" {...menuTrigger('more')}>
                <MoreHorizontal />
              </IconButton>
            }
          >
            <MenuItem icon={<Layers />} onClick={props.handleOpenCreateStemProject}>
              {loc.bigScreen.createStemProject}
            </MenuItem>
            {canEditCover && <CoverMenuItems {...props} />}
          </Popover>
        </KitGroup>

        <KitGroup label={loc.player.fullScreen}>
          <IconButton
            size="toolbar"
            aria-pressed={pinHud}
            label={pinLabel}
            title={`${pinLabel} (H)`}
            onClick={() => look.setPinHud(!pinHud)}
            className={pinHud ? 'bg-accent-purple/35 text-fg' : 'text-fg-secondary'}
          >
            {pinHud ? <Pin /> : <PinOff />}
          </IconButton>
          <IconButton
            size="toolbar"
            label={`${loc.common.close} (Esc)`}
            title={`${loc.common.close} (Esc / F11)`}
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
