import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Settings, Palette, Play, Music, Plug, Globe, Save, Download, Info, Wrench, Keyboard, Speaker, Cpu, Search, X, Disc3 } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import { SETTINGS_TABS, type SettingsTab } from '../../types/navigation';
import { cn } from '../../utils/cn';
import { SettingsStepContext, type OpenStep } from './settingsStepContext';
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
  appearance: 'theme import export wallpaper blur overlay ui scale icon volume osd',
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

const GROUP_IDS = [...new Set(SETTINGS_TABS.map((tab) => tab.group))];

/** The navigation rail, cut down to what matches the search. */
function navGroups(loc: Translations, updateAvailable: boolean, query: string): SettingsNavGroup<SettingsTab>[] {
  const matches = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(query));

  return GROUP_IDS.map((group) => {
    const groupLabel = loc.settings.navGroup[group];
    const items = SETTINGS_TABS.filter((tab) => tab.group === group)
      .map(({ id }) => ({
        id,
        label: id === 'updates' ? loc.updates.title : loc.settings.nav[id],
        icon: TAB_ICONS[id],
        badge: id === 'updates' && updateAvailable && (
          <UpdateBadge data-testid="updates-tab-pill" label={loc.updates.badge} />
        ),
      }))
      .filter((item) => matches(groupLabel, item.label, item.id, TAB_KEYWORDS[item.id]));
    return { id: group, label: groupLabel, items };
  }).filter((group) => group.items.length > 0);
}

export interface SettingsModalProps {
  onClose: () => void;
  activeTab: SettingsTab;
  onSelectTab: (tab: SettingsTab) => void;
  loc: Translations;
  /** Shows the update badge on the Updates tab. */
  updateAvailable: boolean;
  /** Displayed subtly at the bottom of the Settings navigation rail. */
  appVersion: string;
  children: React.ReactNode;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  onClose,
  activeTab,
  onSelectTab,
  loc,
  updateAvailable,
  appVersion,
  children,
}) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const [stepSlot, setStepSlot] = useState<HTMLElement | null>(null);
  const [step, setStep] = useState<OpenStep | null>(null);
  const stepHost = useMemo(() => ({ slot: stepSlot, setStep }), [stepSlot]);
  const isBusy = step?.busy ?? false;
  const opener = step?.opener;
  const [searchQuery, setSearchQuery] = useState('');
  const groups = navGroups(loc, updateAvailable, searchQuery.trim().toLowerCase());
  const firstMatch = groups.at(0)?.items.at(0);

  // Each tab starts at the top.
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [activeTab]);

  // Back from a step: the page is where it was, so the focus returns to the button that opened it.
  useEffect(() => {
    if (!(opener instanceof HTMLElement)) return;
    return () => opener.focus({ preventScroll: true });
  }, [opener]);

  const close = () => {
    if (!isBusy) onClose();
  };
  const leaveStepOrClose = () => {
    if (isBusy) return;
    if (step) step.onBack();
    else onClose();
  };
  const selectTab = (tab: SettingsTab) => {
    if (step && tab === activeTab) step.onBack();
    else onSelectTab(tab);
  };

  return (
    <ModalShell onClose={leaveStepOrClose} size="3xl" labelledBy="settings-title" className="h-[min(88vh,53.75rem)] max-h-[90vh]">
      <ModalHeader
        titleId="settings-title"
        title={loc.settings.title}
        subtitle={loc.settings.subtitle}
        icon={<Settings size={22} />}
        onClose={close}
        closeLabel={loc.settings.close}
      />

      {/* Rail on wide windows, a scrollable strip below 3xl. Only the content column scrolls. */}
      <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col @3xl:flex-row">
          <div
            inert={isBusy}
            className="flex shrink-0 flex-col border-b border-line p-2 @3xl:w-56 @3xl:overflow-y-scroll @3xl:border-r @3xl:border-b-0 @3xl:p-4 @3xl:pr-2.5"
          >
            <div className="mb-2 @3xl:mb-3">
              <TextField
                size="sm"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && firstMatch) {
                    e.preventDefault();
                    selectTab(firstMatch.id);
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

            {groups.length > 0 ? (
              <SettingsNav
                groups={groups}
                value={activeTab}
                onChange={selectTab}
                label={loc.settings.title}
                tabId={tabElementId}
                panelId={TAB_PANEL_ID}
              />
            ) : (
              <div className="px-2 py-4 text-center text-xs text-fg-muted">{loc.commandPalette.noResults}</div>
            )}

            {appVersion && (
              <div className="mt-2 border-t border-line/70 px-2 pt-2.5 font-mono text-2xs font-semibold tracking-wide text-fg-muted @3xl:mt-auto @3xl:pt-3">
                v{appVersion}
              </div>
            )}
          </div>
          <div
            role="tabpanel"
            id={TAB_PANEL_ID}
            aria-labelledby={tabElementId(activeTab)}
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
          >
            {/* Kept in place behind an open step, so it comes back with its state and scroll position. */}
            <ModalBody ref={contentRef} inert={step !== null} className={cn('p-4 sm:p-6', step && 'invisible')}>
              <SettingsStepContext value={stepHost}>{children}</SettingsStepContext>
            </ModalBody>
            <div ref={setStepSlot} />
          </div>
        </div>
      </div>
    </ModalShell>
  );
};
