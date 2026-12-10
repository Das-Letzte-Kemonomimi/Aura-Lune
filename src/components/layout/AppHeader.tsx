import React from 'react';
import { useHoverIntent } from '../../hooks/useHoverIntent';
import { preloadAppSettingsModal } from '../../views/settings/loadAppSettingsModal';
import { Command, Settings } from '../ui/icons';
import { type Language, type Translations } from '../../i18n';
import { AppNavbar, type MainTabType } from './AppNavbar';
import { cn } from '../../utils/cn';
import { Button, IconButton, ToolGroup, UpdateBadge } from '../ui';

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

export const AppHeader: React.FC<AppHeaderProps> = ({
  appVersion,
  updateAvailable,
  updateTitle,
  onOpenUpdates,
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
  return (
    <header className="relative z-30 mb-3 flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-line bg-ink/80 px-3 py-2 shadow-panel">
      {/* App logo and name */}
      <div className="flex min-w-0 shrink-0 items-center gap-2.5">
        <div className="flex shrink-0 flex-col items-center gap-0.5">
          <span className="rounded-sm border border-accent-purple/40 bg-accent-purple/25 px-1.5 py-0.5 text-2xs leading-none font-bold tracking-wide text-accent-purple">
            v{appVersion}
          </span>
          <img
            src={appIconStyle === 'classic' ? '/icon_classic_128.png' : '/icon_lineout_128.png'}
            alt="Auralune Logo"
            className={cn(
              'size-9 shrink-0 rounded-xl border border-line-accent bg-black/25 object-contain shadow-halo-lg',
              appIconStyle === 'classic' ? 'shadow-accent-purple/45' : 'p-0.5 shadow-accent-pink/45',
            )}
          />
        </div>
        {/* With the update pill: the pill is level with the version badge (top), the title level with the logo (bottom). */}
        <div className={cn('flex min-w-0 flex-col items-start', updateAvailable && 'self-stretch justify-between')}>
          {updateAvailable && (
            <button
              type="button"
              onClick={onOpenUpdates}
              title={updateTitle}
              aria-label={updateTitle}
              className="inline-flex items-center rounded-md border border-accent-green/35 bg-accent-green/15 px-1.5 py-0.5 text-2xs leading-none font-bold text-accent-green"
            >
              {loc.updates.badge}
            </button>
          )}
          <h1 className="flex items-center gap-1.5 text-xl font-extrabold tracking-tight whitespace-nowrap sm:text-2xl">
            <span>Auralune</span>
            <span className="text-lg font-semibold text-accent-pink">狐</span>
          </h1>
        </div>
      </div>

      <AppNavbar
        activeTab={activeTab}
        onSelectTab={onSelectTab}
        trackCount={trackCount}
        playlistCount={playlistCount}
        language={language}
        loc={loc}
      />

      {/* Utilities stay at the right edge: command palette and settings */}
      <ToolGroup label={loc.settings.title} className="ml-auto flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenCommandPalette}
          title={loc.nav.commandPaletteTitle}
          aria-label={loc.nav.commandPaletteTitle}
          className="h-8 rounded-xl px-2.5 text-fg-secondary hover:bg-white/8 hover:text-fg"
        >
          <Command className="text-accent-purple" />
          <kbd className="rounded-sm border border-line bg-white/5 px-1 font-mono text-2xs max-nav:hidden">Ctrl K</kbd>
        </Button>
        <IconButton
          size="toolbar"
          label={loc.settings.title}
          title={updateAvailable && updateTitle ? `${loc.settings.title} — ${updateTitle}` : loc.settings.title}
          onClick={onOpenSettings}
          aria-haspopup="dialog"
          {...settingsHoverIntent}
          className={cn('relative text-accent-purple hover:text-accent-purple', isSettingsOpen && 'bg-accent-purple/20')}
        >
          <Settings />
          {updateAvailable && (
            <span className="pointer-events-none absolute -top-2 -right-1 z-1 flex">
              <UpdateBadge data-testid="settings-update-pill" label={loc.updates.badge} />
            </span>
          )}
        </IconButton>
      </ToolGroup>
    </header>
  );
};
