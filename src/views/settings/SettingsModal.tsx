import React, { useEffect, useRef, useState } from 'react';
import { Settings, Palette, Play, Music, Plug, Globe, Save, Download, Info, Wrench, Keyboard, Speaker, Cpu, Search, X, Disc3 } from '../../components/ui/icons';
import { type Translations } from '../../i18n';

export type { SettingsTab } from '../../types/navigation';
import { SETTINGS_TABS, type SettingsNavGroupId, type SettingsTab } from '../../types/navigation';
import {
  IconButton,
  ModalBody,
  ModalHeader,
  ModalShell,
  SettingsNav,
  TextField,
  UpdateBadge,
  type SettingsNavGroup,
} from '../../components/ui';

const TAB_KEYWORDS: Record<SettingsTab, string> = {
  general: 'language tray notifications startup onboarding album playback mode',
  appearance: 'theme import export wallpaper blur overlay glow ui scale icon volume osd',
  player: 'now playing stage cover vinyl tape vu clock visualizer waveform ambience particles lyrics japanese romaji desktop overlay fullscreen full screen backdrop',
  shortcuts: 'hotkeys keybindings keyboard shortcuts bind',
  playback: 'gapless crossfade replaygain normalization queue shuffle loop fade',
  audio: 'output device pipewire wasapi alsa sample rate bit perfect',
  engine: 'dsp rubberband soundtouch bypass block buffer pitch tempo speed equalizer',
  library: 'folders scan watch covers metadata index download folder format quality tempo analysis',
  integrations: 'discord lastfm listenbrainz mpris smtc scrobble rich presence',
  providers: 'spotify youtube acoustid genius lyrics online',
  data: 'backup restore export import reset rebuild clear history recap safety copy playlists favourites plays database repair check cache analysis',
  tools: 'yt-dlp ffmpeg binary external dependencies',
  updates: 'version changelog release check update',
  about: 'credits license build info diagnostics health check logs crash report export debug verbose',
};

const TAB_ICONS: Record<SettingsTab, React.ReactNode> = {
  general: <Settings size={15} />,
  appearance: <Palette size={15} />,
  player: <Disc3 size={15} />,
  shortcuts: <Keyboard size={15} />,
  playback: <Play size={15} />,
  audio: <Speaker size={15} />,
  engine: <Cpu size={15} />,
  library: <Music size={15} />,
  integrations: <Plug size={15} />,
  providers: <Globe size={15} />,
  data: <Save size={15} />,
  tools: <Wrench size={15} />,
  updates: <Download size={15} />,
  about: <Info size={15} />,
};

const TAB_PANEL_ID = 'settings-panel';
const tabElementId = (tab: SettingsTab) => `settings-tab-${tab}`;

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: SettingsTab;
  onSelectTab: (tab: SettingsTab) => void;
  loc: Translations;
  /** Shows the update badge in the top-right corner of the Updates tab. */
  updateAvailable?: boolean;
  /** Displayed subtly at the bottom of the Settings navigation rail. */
  appVersion?: string;
  children: React.ReactNode;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  loc,
  updateAvailable = false,
  appVersion,
  children,
}) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Each tab starts at the top.
  useEffect(() => {
    contentRef.current?.scrollTo?.({ top: 0 });
  }, [activeTab]);

  useEffect(() => {
    if (!isOpen) setSearchQuery('');
  }, [isOpen]);

  if (!isOpen) return null;

  const groups: SettingsNavGroup<SettingsTab>[] = [];
  for (const tab of SETTINGS_TABS) {
    const items = groups.find((g) => g.id === tab.group)?.items;
    const label = tab.id === 'updates' ? loc.updates.title : loc.settings.nav[tab.id];
    const item = {
      id: tab.id,
      label,
      icon: TAB_ICONS[tab.id],
      badge:
        tab.id === 'updates' && updateAvailable ? (
          <UpdateBadge data-testid="updates-tab-pill" label={loc.updates.badge} />
        ) : undefined,
    };
    if (items) (items as (typeof item)[]).push(item);
    else groups.push({ id: tab.group, label: loc.settings.navGroup[tab.group as SettingsNavGroupId], items: [item] });
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredGroups: SettingsNavGroup<SettingsTab>[] = normalizedQuery
    ? groups
        .map((group) => {
          const groupMatch = group.label?.toLowerCase().includes(normalizedQuery);
          const matchingItems = group.items.filter(
            (item) =>
              groupMatch ||
              item.label.toLowerCase().includes(normalizedQuery) ||
              item.id.toLowerCase().includes(normalizedQuery) ||
              TAB_KEYWORDS[item.id].toLowerCase().includes(normalizedQuery),
          );
          return { ...group, items: matchingItems };
        })
        .filter((group) => group.items.length > 0)
    : groups;
  const firstMatchedTab = filteredGroups[0]?.items[0]?.id;

  return (
    <ModalShell onClose={onClose} size="3xl" labelledBy="settings-title" className="h-[min(88vh,53.75rem)] max-h-[90vh]">
      <ModalHeader
        titleId="settings-title"
        title={loc.settings.title}
        subtitle={loc.settings.subtitle}
        icon={<Settings size={22} />}
        onClose={onClose}
        closeLabel={loc.settings.close}
      />

      {/* Rail on wide windows, a scrollable strip below 3xl. Only the content column scrolls. */}
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
          <div className="flex shrink-0 flex-col border-b border-line p-2 @3xl:w-56 @3xl:overflow-y-auto @3xl:border-r @3xl:border-b-0 @3xl:p-4">
            <div className="mb-2 @3xl:mb-3">
              <TextField
                size="sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && firstMatchedTab) {
                    e.preventDefault();
                    onSelectTab(firstMatchedTab);
                  } else if (e.key === 'Escape' && searchQuery) {
                    e.stopPropagation();
                    setSearchQuery('');
                  }
                }}
                icon={<Search size={14} />}
                placeholder={loc.facetsFilter.search}
                aria-label={loc.facetsFilter.search}
                endAction={
                  searchQuery ? (
                    <IconButton size="xs" label={loc.library.clearSearch} onClick={() => setSearchQuery('')}>
                      <X />
                    </IconButton>
                  ) : undefined
                }
              />
            </div>

            {filteredGroups.length > 0 ? (
              <SettingsNav
                groups={filteredGroups}
                value={activeTab}
                onChange={onSelectTab}
                label={loc.settings.title}
                orientation="responsive"
                tabId={tabElementId}
                panelId={TAB_PANEL_ID}
              />
            ) : (
              <div className="px-2 py-4 text-center text-xs text-fg-muted">
                {loc.commandPalette.noResults}
              </div>
            )}

            {(appVersion || updateAvailable) && (
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-line/70 px-2 pt-2.5 @3xl:mt-auto @3xl:pt-3">
                {appVersion && (
                  <span className="font-mono text-2xs font-semibold tracking-wide text-fg-muted">
                    v{appVersion}
                  </span>
                )}
                {updateAvailable && (
                  <button
                    type="button"
                    data-testid="settings-rail-update-btn"
                    onClick={() => onSelectTab('updates')}
                    className="inline-flex items-center rounded-md border border-accent-green/35 bg-accent-green/15 px-1.5 py-0.5 text-2xs leading-none font-bold text-accent-green hover:bg-accent-green/25"
                  >
                    {loc.updates.badge}
                  </button>
                )}
              </div>
            )}
          </div>
          <ModalBody
            ref={contentRef}
            role="tabpanel"
            id={TAB_PANEL_ID}
            aria-labelledby={tabElementId(activeTab)}
            className="min-w-0 flex-1 p-4 sm:p-6"
          >
            {children}
          </ModalBody>
        </div>
      </div>
    </ModalShell>
  );
};
