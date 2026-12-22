import React, { useRef } from 'react';
import { useHoverIntent } from '../../hooks/useHoverIntent';
import { useTrimToFit } from '../../hooks/useTrimToFit';
import { preloadAppSettingsModal } from '../../views/settings/loadAppSettingsModal';
import { Command, Settings } from '../ui/icons';
import { type Language, type Translations } from '../../i18n';
import { AppNavbar, type MainTabType } from './AppNavbar';
import { cn } from '../../utils/cn';
import { Button, IconButton, Kbd, StatusDot } from '../ui';

export interface AppHeaderProps {
  appVersion: string;
  /** A new version (not skipped), or a downloaded update waiting for a restart. */
  updateAvailable: boolean;
  updateTitle: string;
  onOpenUpdates: () => void;
  appIconStyle: string;
  activeTab: MainTabType;
  onSelectTab: (tab: MainTabType) => void;
  trackCount: number;
  playlistCount: number;
  language: Language;
  loc: Translations;
  onOpenCommandPalette: () => void;
  isSettingsOpen: boolean;
  onOpenSettings: () => void;
}

/** What the bar leaves out, step by step, until every tab fits on one line. */
const TRIM_STEPS = [
  '',
  'search',
  'search counts icons',
  'search counts labels',
  'search counts labels brand',
  'search counts labels brand current',
] as const;

export const AppHeader: React.FC<AppHeaderProps> = ({
  updateAvailable,
  updateTitle,
  appIconStyle,
  activeTab,
  onSelectTab,
  trackCount,
  playlistCount,
  language,
  loc,
  onOpenCommandPalette,
  isSettingsOpen,
  onOpenSettings,
}) => {
  const settingsHoverIntent = useHoverIntent(preloadAppSettingsModal);
  const barRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  useTrimToFit(barRef, tabsRef, TRIM_STEPS);
  return (
    <header
      ref={barRef}
      className="group/bar relative z-30 mb-3 flex min-w-0 shrink-0 items-center gap-3 rounded-2xl border border-line bg-ink/80 px-2.5 py-1.5 shadow-panel"
    >
      {/* App logo and name */}
      <div className="flex shrink-0 items-center gap-2">
        <img
          src={appIconStyle === 'classic' ? '/icon_classic_128.png' : '/icon_lineout_128.png'}
          alt="Auralune Logo"
          className={cn(
            'size-8 shrink-0 rounded-xl border border-line-accent bg-black/25 object-contain shadow-halo-lg',
            appIconStyle === 'classic' ? 'shadow-accent-purple/45' : 'p-0.5 shadow-accent-pink/45',
          )}
        />
        <h1 className="flex items-center gap-1.5 text-xl font-extrabold tracking-tight whitespace-nowrap">
          <span className="group-data-[trim~=brand]/bar:sr-only">Auralune</span>
          <span className="text-lg font-semibold text-accent-pink">狐</span>
        </h1>
      </div>

      <AppNavbar
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        trackCount={trackCount}
        playlistCount={playlistCount}
        language={language}
        loc={loc}
        tabsRef={tabsRef}
      />

      {/* Utilities stay at the right edge: command palette and settings */}
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenCommandPalette}
          title={loc.nav.commandPaletteTitle}
          aria-label={loc.nav.commandPaletteTitle}
          className="h-8 rounded-xl px-2.5 text-fg-secondary hover:bg-white/8 hover:text-fg"
        >
          <Command />
          <Kbd size="xs" className="group-data-[trim~=search]/bar:hidden">Ctrl K</Kbd>
        </Button>
        <IconButton
          size="toolbar"
          label={loc.settings.title}
          title={updateAvailable && updateTitle ? `${loc.settings.title} — ${updateTitle}` : loc.settings.title}
          onClick={onOpenSettings}
          aria-haspopup="dialog"
          {...settingsHoverIntent}
          className={cn('relative', isSettingsOpen && 'bg-place text-white hover:text-white')}
        >
          <Settings />
          {updateAvailable && (
            <span
              data-testid="settings-update-dot"
              aria-hidden="true"
              className="pointer-events-none absolute top-1 right-1 flex"
            >
              <StatusDot
                tone="green"
                className="size-2 ring-2 ring-ink motion-safe:animate-update-dot"
              />
            </span>
          )}
        </IconButton>
      </div>
    </header>
  );
};
