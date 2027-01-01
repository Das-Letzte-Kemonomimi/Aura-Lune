import React, { useRef, useState } from 'react';
import { Search } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { useShortcutKeyLabels } from '../../hooks/useShortcutBindings';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import { cn } from '../../utils/cn';
import { Kbd, ModalShell } from '../ui';
import type { CommandItem } from './command-palette/commandItem';
import { type SystemCommandActions, systemCommands } from './command-palette/systemCommands';
import { usePaletteResults } from './command-palette/usePaletteResults';

interface CommandPaletteModalProps extends SystemCommandActions {
  albums: AlbumRecord[];
  currentLang?: Language;
  onClose: () => void;
  onPlayTrack: (track: TrackRecord) => void;
  onAddToQueue: (track: TrackRecord) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  albums,
  currentLang = 'en',
  onClose,
  onPlayTrack,
  onAddToQueue,
  ...actions
}) => {
  const loc = getTranslations(currentLang);
  const keysOf = useShortcutKeyLabels(loc);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);

  const items = usePaletteResults({
    query,
    commands: systemCommands(actions, loc, keysOf),
    albums,
    onPlayTrack,
    onAddToQueue,
    onOpenLibrary: () => actions.onSelectTab('library'),
  });

  const execute = (run: () => void) => {
    run();
    onClose();
  };

  const moveSelection = (step: 1 | -1) => {
    if (items.length === 0) return;
    const next = (selectedIndex + step + items.length) % items.length;
    setSelectedIndex(next);
    listRef.current?.querySelectorAll('[data-command]')[next]?.scrollIntoView({ block: 'nearest' });
  };

  /** Only a pointer that really moved selects: the arrow keys scroll the rows under a resting one. */
  const selectWithPointer = (e: React.MouseEvent, index: number) => {
    const last = pointerRef.current;
    pointerRef.current = { x: e.clientX, y: e.clientY };
    if (last && (last.x !== e.clientX || last.y !== e.clientY)) setSelectedIndex(index);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        moveSelection(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveSelection(-1);
        break;
      case 'Enter': {
        e.preventDefault();
        const item = items.at(selectedIndex);
        if (item) execute((e.shiftKey && item.runSecondary) || item.run);
        break;
      }
    }
  };

  const sectionLabels: Record<CommandItem['type'], string> = {
    action: loc.library.actions,
    track: loc.library.tracks,
    album: loc.library.albums,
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
          autoFocus
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          aria-label={loc.commandPalette.placeholder}
          placeholder={loc.commandPalette.placeholder}
          className="w-full bg-transparent text-base font-medium text-fg outline-none focus-visible:shadow-none"
        />
        <Kbd size="xs">ESC</Kbd>
      </div>

      {/* Results list */}
      <div ref={listRef} className="flex flex-1 flex-col gap-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div className="py-9 text-center text-sm text-fg-muted">{loc.commandPalette.noResults}</div>
        ) : (
          items.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            const showHeader = idx === 0 || items[idx - 1].type !== item.type;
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
                  data-command
                  onClick={() => execute(item.run)}
                  onMouseMove={(e) => selectWithPointer(e, idx)}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-xl border px-3.5 py-2.5 transition-colors duration-150',
                    isSelected ? 'border-accent-purple/45 bg-accent-purple/20' : 'border-transparent bg-transparent',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150',
                        isSelected ? 'bg-accent-purple text-on-accent' : 'bg-white/5 text-fg-secondary',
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
                      <div className={cn('truncate text-xs', isSelected ? 'text-on-accent' : 'text-fg-secondary')}>
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  {item.badge && (
                    <span className="ml-3 shrink-0 rounded-md bg-white/8 px-2 py-1 text-xs font-semibold text-fg-secondary">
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
      <div className="flex items-center justify-between border-t border-line bg-black/25 px-4.5 py-2.5 text-xs text-fg-muted">
        <div className="flex flex-wrap gap-3.5">
          <span>
            <Kbd size="xs">↑↓</Kbd> Navigate
          </span>
          <span>
            <Kbd size="xs">↵</Kbd> Select
          </span>
          <span>
            <Kbd size="xs">Shift ↵</Kbd> {loc.library.addToQueue}
          </span>
        </div>
        <span>{keysOf('commandPalette')}</span>
      </div>
    </ModalShell>
  );
};
