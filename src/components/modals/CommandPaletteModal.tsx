import type { AppTab } from '../../types/navigation';
import type { AlbumRecord, LibraryTrackPage, TrackRecord } from '../../types/library';
import type { AmbienceMode } from '../player';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Search,
  Music,
  Disc,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Shuffle,
  Sliders,
  Sparkles,
  Maximize2,
  Activity,
  Layers,
  Square,
  Download,
  ExternalLink,
  Waves,
  Disc3,
  Headphones,
  Wrench,
} from '../ui/icons';
import { invoke } from '../../api/ipc';
import { requestOpenSettings } from '../../state/settingsNavigation';
import { type Language, getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Kbd, ModalShell } from '../ui';

export interface CommandItem {
  id: string;
  type: 'track' | 'album' | 'artist' | 'action';
  title: string;
  subtitle?: string;
  icon: React.ReactNode;
  badge?: string;
  onExecute: () => void;
  onSecondaryExecute?: () => void;
}

interface CommandPaletteModalProps {
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  isPlaying: boolean;
  currentLang?: Language;
  stopAfterCurrent?: boolean;
  onClose: () => void;
  onPlayTrack: (track: TrackRecord) => void;
  onAddToQueue?: (track: TrackRecord) => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onToggleShuffle: () => void;
  onToggleStopAfterCurrent?: () => void;
  onSetAmbience: (mode: AmbienceMode) => void;
  onSetDspEngine: (engine: 'RubberBand' | 'SoundTouch') => void;
  onResetDsp: () => void;
  onOpenBigScreen: () => void;
  onOpenReplayGainScanner: () => void;
  onOpenSoundscape?: () => void;
  onOpenHarmonicSuggester?: () => void;
  onOpenAutoEq?: () => void;
  onOpenParametricEq?: () => void;
  onOpenDynamicsStudio?: () => void;
  onShuffleAll?: () => void;
  onOpenHealthCheck?: () => void;
  onSelectTab: (tab: AppTab) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  tracks,
  albums,
  isPlaying,
  currentLang = 'en',
  stopAfterCurrent = false,
  onClose,
  onPlayTrack,
  onAddToQueue,
  onTogglePlay,
  onNext,
  onPrevious,
  onToggleShuffle,
  onToggleStopAfterCurrent,
  onSetAmbience,
  onSetDspEngine,
  onResetDsp,
  onOpenBigScreen,
  onOpenReplayGainScanner,
  onOpenSoundscape,
  onOpenHarmonicSuggester,
  onOpenAutoEq,
  onOpenParametricEq,
  onOpenDynamicsStudio,
  onShuffleAll,
  onOpenHealthCheck,
  onSelectTab,
}) => {
  const loc = getTranslations(currentLang);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [remoteTracks, setRemoteTracks] = useState<TrackRecord[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // When the full 50k track list is not loaded in JS memory, query SQLite directly.
  useEffect(() => {
    const trimmed = query.trim();
    if (tracks.length > 0 || !trimmed) {
      setRemoteTracks([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      invoke<LibraryTrackPage | undefined>('query_library_tracks', {
        query: {
          search: trimmed,
          sort_field: 'default',
          sort_order: 'asc',
          page: 1,
          page_size: 20,
        },
      })
        .then((res) => {
          if (!cancelled && res && Array.isArray(res.tracks)) {
            setRemoteTracks(res.tracks);
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteTracks([]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, tracks.length]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // All fixed system actions
  const systemActions: CommandItem[] = useMemo(() => {
    return [
      {
        id: 'action-play-pause',
        type: 'action',
        title: isPlaying
          ? loc.commandPalette.actionPause
          : loc.commandPalette.actionPlay,
        subtitle: loc.commandPalette.actionPlayerControl,
        icon: isPlaying ? <Pause size={18} /> : <Play size={18} />,
        badge: 'Space',
        onExecute: () => {
          onTogglePlay();
          onClose();
        },
      },
      {
        id: 'action-next',
        type: 'action',
        title: loc.commandPalette.actionNext,
        subtitle: loc.commandPalette.actionNextSubtitle,
        icon: <SkipForward size={18} />,
        badge: 'N',
        onExecute: () => {
          onNext();
          onClose();
        },
      },
      {
        id: 'action-prev',
        type: 'action',
        title: loc.commandPalette.actionPrev,
        subtitle: loc.commandPalette.actionPrevSubtitle,
        icon: <SkipBack size={18} />,
        badge: 'P',
        onExecute: () => {
          onPrevious();
          onClose();
        },
      },
      {
        id: 'action-shuffle',
        type: 'action',
        title: loc.commandPalette.actionShuffle,
        subtitle: loc.commandPalette.actionShuffleSubtitle,
        icon: <Shuffle size={18} />,
        onExecute: () => {
          onToggleShuffle();
          onClose();
        },
      },
      {
        id: 'action-shuffle-all',
        type: 'action',
        title: loc.commandPalette.actionShuffleAll,
        subtitle: loc.commandPalette.actionShuffleAllSubtitle,
        icon: <Shuffle size={18} className="text-accent-pink" />,
        badge: '1.0',
        onExecute: () => {
          if (onShuffleAll) {
            onShuffleAll();
          }
          onClose();
        },
      },
      {
        id: 'action-health-check',
        type: 'action',
        title: loc.commandPalette.actionHealthCheck,
        subtitle: loc.commandPalette.actionHealthCheckSubtitle,
        icon: <Activity size={18} className="text-accent-green" />,
        badge: 'v1.0',
        onExecute: () => {
          if (onOpenHealthCheck) {
            onOpenHealthCheck();
          }
          onClose();
        },
      },
      {
        id: 'action-stop-after-current',
        type: 'action',
        title: `${loc.commandPalette.actionStopAfterCurrent} ${stopAfterCurrent ? `• ${loc.commandPalette.activeTag}` : ''}`,
        subtitle: loc.commandPalette.actionStopAfterCurrentSubtitle,
        icon: <Square size={18} className={stopAfterCurrent ? 'fill-accent-pink' : undefined} />,
        badge: stopAfterCurrent ? 'ON' : 'OFF',
        onExecute: () => {
          if (onToggleStopAfterCurrent) {
            onToggleStopAfterCurrent();
          }
          onClose();
        },
      },
      {
        id: 'action-url-import',
        type: 'action',
        title: loc.commandPalette.actionUrlImport,
        subtitle: loc.commandPalette.actionUrlImportSubtitle,
        icon: <Download size={18} />,
        badge: 'yt-dlp',
        onExecute: () => {
          onSelectTab('downloads');
          onClose();
        },
      },
      {
        id: 'action-downloads-window',
        type: 'action',
        title: loc.downloads.openWindow,
        subtitle: loc.downloads.subtitle,
        icon: <ExternalLink size={18} />,
        badge: 'yt-dlp',
        onExecute: () => {
          void invoke('open_downloads_window');
          onClose();
        },
      },
      {
        id: 'action-external-tools',
        type: 'action',
        title: loc.commandPalette.actionExternalTools,
        subtitle: loc.commandPalette.actionExternalToolsSubtitle,
        icon: <Wrench size={18} />,
        onExecute: () => {
          requestOpenSettings('tools');
          onClose();
        },
      },
      {
        id: 'action-big-screen',
        type: 'action',
        title: loc.commandPalette.actionBigScreen,
        subtitle: loc.commandPalette.actionBigScreenSubtitle,
        icon: <Maximize2 size={18} />,
        badge: 'F11',
        onExecute: () => {
          onOpenBigScreen();
          onClose();
        },
      },
      {
        id: 'action-soundscape-mixer',
        type: 'action',
        title: loc.commandPalette.actionSoundscape,
        subtitle: loc.commandPalette.actionSoundscapeSubtitle,
        icon: <Waves size={18} />,
        badge: 'Ambience',
        onExecute: () => {
          if (onOpenSoundscape) {
            onOpenSoundscape();
          }
          onClose();
        },
      },
      {
        id: 'action-harmonic-suggester',
        type: 'action',
        title: loc.commandPalette.actionHarmonicSuggester,
        subtitle: loc.commandPalette.actionHarmonicSuggesterSubtitle,
        icon: <Disc3 size={18} />,
        badge: 'DJ / Camelot',
        onExecute: () => {
          if (onOpenHarmonicSuggester) {
            onOpenHarmonicSuggester();
          }
          onClose();
        },
      },
      {
        id: 'action-auto-eq-profiles',
        type: 'action',
        title: loc.commandPalette.actionAutoEq,
        subtitle: loc.commandPalette.actionAutoEqSubtitle,
        icon: <Headphones size={18} />,
        badge: 'AutoEQ',
        onExecute: () => {
          if (onOpenAutoEq) {
            onOpenAutoEq();
          }
          onClose();
        },
      },
      {
        id: 'action-parametric-eq',
        type: 'action',
        title: loc.commandPalette.actionParametricEq,
        subtitle: loc.commandPalette.actionParametricEqSubtitle,
        icon: <Sliders size={18} />,
        badge: 'PEQ Studio',
        onExecute: () => {
          if (onOpenParametricEq) {
            onOpenParametricEq();
          }
          onClose();
        },
      },
      {
        id: 'action-dynamics-studio',
        type: 'action',
        title: loc.commandPalette.actionDynamics,
        subtitle: loc.commandPalette.actionDynamicsSubtitle,
        icon: <Activity size={18} />,
        badge: 'Dynamics',
        onExecute: () => {
          if (onOpenDynamicsStudio) {
            onOpenDynamicsStudio();
          }
          onClose();
        },
      },
      // Ambience modes
      {
        id: 'action-ambience-sakura',
        type: 'action',
        title: loc.commandPalette.actionAmbienceSakura,
        subtitle: loc.commandPalette.actionAmbienceSakuraSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('sakura');
          onClose();
        },
      },
      {
        id: 'action-ambience-neon-rain',
        type: 'action',
        title: loc.commandPalette.actionAmbienceNeon,
        subtitle: loc.commandPalette.actionAmbienceNeonSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('neon_rain');
          onClose();
        },
      },
      {
        id: 'action-ambience-meteor',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMeteor,
        subtitle: loc.commandPalette.actionAmbienceMeteorSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('meteor_shower');
          onClose();
        },
      },
      {
        id: 'action-ambience-matrix',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMatrix,
        subtitle: loc.commandPalette.actionAmbienceMatrixSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('matrix_rain');
          onClose();
        },
      },
      {
        id: 'action-ambience-momiji',
        type: 'action',
        title: loc.commandPalette.actionAmbienceMomiji,
        subtitle: loc.commandPalette.actionAmbienceMomijiSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('momiji');
          onClose();
        },
      },
      {
        id: 'action-ambience-fireflies',
        type: 'action',
        title: loc.commandPalette.actionAmbienceFireflies,
        subtitle: loc.commandPalette.actionAmbienceFirefliesSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('fireflies');
          onClose();
        },
      },
      {
        id: 'action-ambience-snow',
        type: 'action',
        title: loc.commandPalette.actionAmbienceSnow,
        subtitle: loc.commandPalette.actionAmbienceSnowSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('snow');
          onClose();
        },
      },
      {
        id: 'action-ambience-embers',
        type: 'action',
        title: loc.commandPalette.actionAmbienceEmbers,
        subtitle: loc.commandPalette.actionAmbienceEmbersSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('embers');
          onClose();
        },
      },
      {
        id: 'action-ambience-off',
        type: 'action',
        title: loc.commandPalette.actionAmbienceOff,
        subtitle: loc.commandPalette.actionAmbienceOffSubtitle,
        icon: <Sparkles size={18} />,
        onExecute: () => {
          onSetAmbience('off');
          onClose();
        },
      },
      // DSP Engines
      {
        id: 'action-dsp-rubberband',
        type: 'action',
        title: loc.commandPalette.actionDspRubberBand,
        subtitle: loc.commandPalette.actionDspRubberBandSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onSetDspEngine('RubberBand');
          onClose();
        },
      },
      {
        id: 'action-dsp-soundtouch',
        type: 'action',
        title: loc.commandPalette.actionDspSoundTouch,
        subtitle: loc.commandPalette.actionDspSoundTouchSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onSetDspEngine('SoundTouch');
          onClose();
        },
      },
      {
        id: 'action-dsp-reset',
        type: 'action',
        title: loc.commandPalette.actionDspReset,
        subtitle: loc.commandPalette.actionDspResetSubtitle,
        icon: <Sliders size={18} />,
        onExecute: () => {
          onResetDsp();
          onClose();
        },
      },
      {
        id: 'action-scan-replaygain',
        type: 'action',
        title: loc.commandPalette.actionScanReplaygain,
        subtitle: loc.commandPalette.actionScanReplaygainSubtitle,
        icon: <Activity size={18} />,
        onExecute: () => {
          onOpenReplayGainScanner();
          onClose();
        },
      },
      // Tab navigation
      {
        id: 'action-nav-player',
        type: 'action',
        title: loc.commandPalette.actionNavPlayer,
        subtitle: loc.commandPalette.actionNavPlayerSubtitle,
        icon: <Music size={18} />,
        badge: '1',
        onExecute: () => {
          onSelectTab('player');
          onClose();
        },
      },
      {
        id: 'action-nav-library',
        type: 'action',
        title: loc.commandPalette.actionNavLibrary,
        subtitle: loc.commandPalette.actionNavLibrarySubtitle,
        icon: <Layers size={18} />,
        badge: '2',
        onExecute: () => {
          onSelectTab('library');
          onClose();
        },
      },
      {
        id: 'action-nav-dsp',
        type: 'action',
        title: loc.commandPalette.actionNavDsp,
        subtitle: loc.commandPalette.actionNavDspSubtitle,
        icon: <Sliders size={18} />,
        badge: '3',
        onExecute: () => {
          onSelectTab('dsp');
          onClose();
        },
      },
    ];
  }, [isPlaying, loc, stopAfterCurrent, onTogglePlay, onClose, onNext, onPrevious, onToggleShuffle, onShuffleAll, onOpenHealthCheck, onToggleStopAfterCurrent, onOpenBigScreen, onOpenSoundscape, onOpenHarmonicSuggester, onOpenAutoEq, onOpenParametricEq, onOpenDynamicsStudio, onSetAmbience, onSetDspEngine, onResetDsp, onOpenReplayGainScanner, onSelectTab]);

  // Filtered results
  const filteredItems: CommandItem[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return systemActions;
    }

    const results: CommandItem[] = [];

    // 1. System actions matching the query
    for (const act of systemActions) {
      if (
        act.title.toLowerCase().includes(q) ||
        (act.subtitle && act.subtitle.toLowerCase().includes(q))
      ) {
        results.push(act);
      }
    }

    // 2. Library tracks (SQLite results when full tracks array is not loaded in JS)
    const candidateTracks = tracks.length > 0 ? tracks : remoteTracks;
    for (const t of candidateTracks) {
      if (
        tracks.length === 0 ||
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        (t.album_artist && t.album_artist.toLowerCase().includes(q))
      ) {
        results.push({
          id: `track-${t.id}`,
          type: 'track',
          title: t.title,
          subtitle: `${t.artist}${t.album_artist ? ` • ${t.album_artist}` : ''}`,
          icon: <Music size={18} />,
          badge: t.format?.toUpperCase(),
          onExecute: () => {
            onPlayTrack(t);
            onClose();
          },
          onSecondaryExecute: onAddToQueue
            ? () => {
                onAddToQueue(t);
                onClose();
              }
            : undefined,
        });
      }
      if (results.length >= 35) break;
    }

    // 3. Albums
    for (const a of albums) {
      if (
        a.title.toLowerCase().includes(q) ||
        a.album_artist.toLowerCase().includes(q)
      ) {
        results.push({
          id: `album-${a.id}`,
          type: 'album',
          title: a.title,
          subtitle: a.album_artist,
          icon: <Disc size={18} />,
          badge: a.year ? a.year.toString() : 'Album',
          onExecute: () => {
            onSelectTab('library');
            onClose();
          },
        });
      }
      if (results.length >= 45) break;
    }

    return results;
  }, [query, systemActions, tracks, remoteTracks, albums, onClose, onPlayTrack, onAddToQueue, onSelectTab]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Keyboard handling
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1 < filteredItems.length ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredItems.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = filteredItems[selectedIndex];
      if (!item) return;
      if (e.shiftKey && item.onSecondaryExecute) {
        item.onSecondaryExecute();
      } else {
        item.onExecute();
      }
    }
  };

  const sectionLabels: Record<CommandItem['type'], string> = {
    action: loc.library.actions,
    track: loc.library.tracks,
    album: loc.library.albums,
    artist: loc.library.artists,
  };

  return (
    <ModalShell
      onClose={onClose}
      layer="top"
      placement="top"
      size="lg"
      className="max-h-[65vh]"
      label={loc.commandPalette.placeholder}
    >
        <div className="flex items-center gap-3 border-b border-line bg-white/2 px-5 py-4">
          <Search size={22} className="shrink-0 text-accent-purple" />
          {/* Borderless by design: the field is focused for as long as the palette is open, so the
              panel itself shows where typing goes and a focus ring would only outline the header. */}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label={loc.commandPalette.placeholder}
            placeholder={loc.commandPalette.placeholder}
            className="w-full bg-transparent text-base font-medium text-fg outline-none focus-visible:shadow-none"
          />
          <Kbd size="xs">ESC</Kbd>
        </div>

        {/* Results list */}
        <div
          ref={listRef}
          className="flex flex-1 flex-col gap-1 overflow-y-auto p-2"
        >
          {filteredItems.length === 0 ? (
            <div className="py-9 text-center text-sm text-fg-muted">
              {loc.commandPalette.noResults}
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const showHeader = idx === 0 || filteredItems[idx - 1].type !== item.type;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div
                      role="presentation"
                      className={cn(
                        'px-3 pb-1 text-2xs font-bold tracking-wider uppercase text-fg-muted',
                        idx === 0 ? 'pt-1' : 'pt-2.5',
                      )}
                    >
                      {sectionLabels[item.type]}
                    </div>
                  )}
                  <div
                    onClick={item.onExecute}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 transition-colors duration-150',
                      isSelected ? 'bg-accent-purple/20' : 'bg-transparent',
                      isSelected ? 'border-accent-purple/45' : 'border-transparent',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={cn(
                          'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150',
                          isSelected ? 'bg-accent-purple' : 'bg-white/5',
                          isSelected ? 'text-on-accent' : 'text-fg-secondary',
                        )}
                      >
                        {item.icon}
                      </div>
                      <div className="min-w-0">
                        <div
                          className={cn(
                            'truncate text-md font-semibold',
                            isSelected ? 'text-fg' : 'text-fg-secondary',
                          )}
                        >
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div
                            className={cn(
                              'truncate text-xs',
                              isSelected ? 'text-on-accent' : 'text-fg-secondary',
                            )}
                          >
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </div>

                    {item.badge && (
                      <span
                        className="ml-3 shrink-0 rounded-md bg-white/8 px-2 py-1 text-xs font-semibold text-fg-secondary"
                      >
                        {item.badge}
                      </span>
                    )}
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div
          className="flex items-center justify-between border-t border-line bg-black/25 px-4.5 py-2.5 text-xs text-fg-muted"
        >
          <div className="flex flex-wrap gap-3.5">
            <span>
              <Kbd size="xs">↑↓</Kbd> Navigate
            </span>
            <span>
              <Kbd size="xs">↵</Kbd> Select
            </span>
            {onAddToQueue && (
              <span>
                <Kbd size="xs">Shift ↵</Kbd> {loc.library.addToQueue}
              </span>
            )}
          </div>
          <div>
            <span>Ctrl + K</span>
          </div>
        </div>
    </ModalShell>
  );
};
