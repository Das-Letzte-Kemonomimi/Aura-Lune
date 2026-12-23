import type { AppTab } from '../../types/navigation';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { AmbienceMode } from '../player/ambienceModes';
import React, { useState, useEffect, useRef } from 'react';
import { Search } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Kbd, ModalShell } from '../ui';
import type { CommandItem } from './command-palette/commandItem';
import { usePaletteResults } from './command-palette/usePaletteResults';
import { useSystemActions } from './command-palette/useSystemActions';

export type { CommandItem } from './command-palette/commandItem';

export interface CommandPaletteModalProps {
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
  onOpenAudioPath: () => void;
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
  onOpenAudioPath,
  onOpenHealthCheck,
  onSelectTab,
}) => {
  const loc = getTranslations(currentLang);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const systemActions = useSystemActions({
    isPlaying,
    stopAfterCurrent,
    onTogglePlay,
    onClose,
    onNext,
    onPrevious,
    onToggleShuffle,
    onShuffleAll,
    onOpenAudioPath,
    onOpenHealthCheck,
    onToggleStopAfterCurrent,
    onOpenBigScreen,
    onOpenSoundscape,
    onOpenHarmonicSuggester,
    onOpenAutoEq,
    onOpenParametricEq,
    onOpenDynamicsStudio,
    onSetAmbience,
    onSetDspEngine,
    onResetDsp,
    onOpenReplayGainScanner,
    onSelectTab,
    loc,
  });
  const filteredItems = usePaletteResults({
    query,
    systemActions,
    tracks,
    albums,
    onClose,
    onPlayTrack,
    onAddToQueue,
    onSelectTab,
  });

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
          <Search size={22} className="shrink-0" />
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
