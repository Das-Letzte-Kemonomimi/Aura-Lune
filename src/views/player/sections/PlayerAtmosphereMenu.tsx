import React, { useCallback, useState } from 'react';
import { Image as ImageIcon, Moon, Trash2, Upload, Waves } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { AMBIENCE_MODES } from '../../../components/player/ambienceModes';
import { Button, Chip, IconButton, Popover, SliderRow } from '../../../components/ui';
import { useIsBrightWallpaper } from '../../../hooks/useIsBrightWallpaper';
import { SURFACE_OPACITY_MIN, useSurfaceOpacity } from '../../../hooks/useThemeManager';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { soundscapeEngine } from '../../../utils/soundscapeAudio';
import { BRIGHT_WALLPAPER_MIN_DIM } from '../../../utils/wallpaperBrightness';
import { ambienceName, isSleepTimerActive, sleepTimerLabel } from './playerAtmosphereModel';

export type PlayerAtmosphereMenuProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'themeBgImage'
  | 'themeOverlay'
  | 'themeBlur'
  | 'handleThemeOverlayChange'
  | 'handleThemeBlurChange'
  | 'handlePickWallpaperFromDisk'
  | 'handleRemoveBgImage'
  | 'ambienceMode'
  | 'onSelectAmbience'
  | 'isSoundscapeOpen'
  | 'setIsSoundscapeOpen'
  | 'setIsSleepTimerOpen'
  | 'handleSetSleepTimer'
  | 'handleCancelSleepTimer'
  | 'sleepTimerFadeOut'
  | 'sleepTimerRemainingSec'
  | 'sleepTimerTargetMode'
>;

const SLEEP_MINUTES = [15, 30, 60] as const;
const percent = (v: number) => `${Math.round(v * 100)}%`;
const chipClass = 'rounded-full px-3';

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-ui font-bold text-fg">{title}</h2>
      {children}
    </section>
  );
}

/** The room around the music: wallpaper, falling petals, background sounds and the sleep timer. */
export const PlayerAtmosphereMenu: React.FC<PlayerAtmosphereMenuProps> = React.memo(({
  ambienceMode,
  handleCancelSleepTimer,
  handlePickWallpaperFromDisk,
  handleRemoveBgImage,
  handleSetSleepTimer,
  handleThemeBlurChange,
  handleThemeOverlayChange,
  isSoundscapeOpen,
  loc,
  onSelectAmbience,
  setIsSleepTimerOpen,
  setIsSoundscapeOpen,
  sleepTimerFadeOut,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  themeBgImage,
  themeBlur,
  themeOverlay,
}) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const [surfaceOpacity, setSurfaceOpacity] = useSurfaceOpacity();
  const isBright = useIsBrightWallpaper(themeBgImage);
  // Read while rendering: the mixer changes the engine directly, and closing it flips `isSoundscapeOpen`, which re-renders this menu.
  const soundscapeActive = soundscapeEngine.isSoundscapeActive();
  const sleeping = isSleepTimerActive(sleepTimerRemainingSec, sleepTimerTargetMode);
  const anythingOn = ambienceMode !== 'off' || soundscapeActive || sleeping;

  return (
    <Popover
      open={open}
      onClose={close}
      fixed
      maxHeightPx={600}
      role="dialog"
      label={loc.player.atmosphere}
      className="w-93 max-w-[calc(100vw-2rem)] gap-4 p-4"
      trigger={
        <IconButton
          label={loc.player.atmosphere}
          title={loc.player.atmosphereTitle}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn('text-fg-secondary', anythingOn && 'bg-accent-purple/25 text-lit-purple')}
        >
          <ImageIcon />
        </IconButton>
      }
    >
      <Group title={loc.player.background}>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => void handlePickWallpaperFromDisk()}>
            <Upload />
            {loc.settings.chooseWallpaper}
          </Button>
          {themeBgImage && (
            <Button size="sm" variant="ghost" onClick={() => void handleRemoveBgImage()}>
              <Trash2 />
              {loc.common.remove}
            </Button>
          )}
        </div>
        <SliderRow label={loc.player.dim} min={0} max={0.9} step={0.05} value={themeOverlay} format={percent} disabled={!themeBgImage} onChange={handleThemeOverlayChange} />
        {isBright && themeOverlay < BRIGHT_WALLPAPER_MIN_DIM && (
          <p className="text-xs text-fg-secondary">{loc.player.brightWallpaperNote}</p>
        )}
        <SliderRow label={loc.settings.themeBlur} min={0} max={30} step={1} value={themeBlur} format={(v) => `${v} px`} disabled={!themeBgImage} onChange={handleThemeBlurChange} />
        <SliderRow label={loc.player.panelStrength} min={SURFACE_OPACITY_MIN} max={1} step={0.05} value={surfaceOpacity} format={percent} onChange={setSurfaceOpacity} />
      </Group>

      <Group title={loc.nav.effects}>
        <div className="flex flex-wrap gap-1.5">
          {AMBIENCE_MODES.map((mode) => (
            <Chip key={mode} pressed={ambienceMode === mode} onClick={() => onSelectAmbience(mode)} className={chipClass}>
              {mode === 'off' ? loc.player.ambienceNone : ambienceName(loc, mode)}
            </Chip>
          ))}
        </div>
      </Group>

      <Group title={loc.player.sleepTimer}>
        <div className="flex flex-wrap gap-1.5">
          {sleeping && (
            <Chip pressed onClick={handleCancelSleepTimer} title={loc.player.turnOffSleepTimer} className={chipClass}>
              <Moon />
              {sleepTimerLabel(loc, sleepTimerRemainingSec, sleepTimerTargetMode)}
            </Chip>
          )}
          {SLEEP_MINUTES.map((minutes) => (
            <Button key={minutes} size="sm" onClick={() => handleSetSleepTimer(minutes, sleepTimerFadeOut)} className={chipClass}>
              {fmt(loc.sleepTimerModal.minutesShort, String(minutes))}
            </Button>
          ))}
          <Button size="sm" onClick={() => handleSetSleepTimer('end_of_track', sleepTimerFadeOut)} className={chipClass}>
            {loc.sleepTimerModal.endOfTrack}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-haspopup="dialog"
            onClick={() => {
              close();
              setIsSleepTimerOpen(true);
            }}
          >
            {loc.player.moreOptions}
          </Button>
        </div>
      </Group>

      <Group title={loc.nav.soundscape}>
        <Chip
          tone="purple"
          pressed={soundscapeActive}
          aria-haspopup="dialog"
          aria-expanded={isSoundscapeOpen}
          title={loc.player.soundscapeTooltip}
          onClick={() => {
            close();
            setIsSoundscapeOpen(true);
          }}
          className={cn(chipClass, 'self-start')}
        >
          <Waves />
          {loc.player.soundscapeTooltip}
        </Chip>
      </Group>
    </Popover>
  );
});

PlayerAtmosphereMenu.displayName = 'PlayerAtmosphereMenu';
