import React, { useCallback, useId, useRef, useState } from 'react';
import { History, Search, X } from '../../../components/ui/icons';
import { Button, IconButton, MenuItem, Popover, Spinner, TextField } from '../../../components/ui';
import { useRecentSearches } from '../../../hooks/useRecentSearches';
import { useSearchSuggestions, useSuggestionsPreference } from '../../../hooks/useSearchSuggestions';
import type { ProviderStatus } from '../../../types/integrations';
import { isComposingKey } from '../../../utils/isComposingKey';
import type { SearchCopy } from '../searchCopy';
import { suggestionRows, type SuggestionRow } from '../searchSuggestModel';

interface SearchFieldProps {
  copy: SearchCopy;
  /** The source the suggestions come from. */
  provider: ProviderStatus | null;
  disabled: boolean;
  value: string;
  onChange: (value: string) => void;
  /** Searches what the field holds, or `query`: a row picked from the list. */
  onSubmit: (query?: string) => void;
  onClear: () => void;
  canClear: boolean;
  isSearching: boolean;
}

/**
 * The search field with its list of earlier searches and suggestions. The list opens on typing, a
 * click or the arrow keys, never on focus alone: the field takes focus whenever the tab opens.
 * Focus stays in the field, and the arrow keys mark a row of the list.
 */
export function SearchField({
  copy,
  provider,
  disabled,
  value,
  onChange,
  onSubmit,
  onClear,
  canClear,
  isSearching,
}: SearchFieldProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const providerId = provider?.id ?? '';
  // Opened for one source: it is closed under any other.
  const [openFor, setOpenFor] = useState<string | null>(null);
  // The marked row, with the list it was marked in. That list holds still while the mark lasts, so
  // suggestions that arrive late cannot move the marked row or take it away.
  const [mark, setMark] = useState<{ rows: SuggestionRow[]; index: number } | null>(null);
  const open = !disabled && openFor === providerId;

  const { recentSearches, clearRecentSearches } = useRecentSearches();
  const [suggestionsOn] = useSuggestionsPreference();
  const suggestions = useSearchSuggestions({
    providerId,
    query: value,
    enabled: open && suggestionsOn && provider?.auth_status.kind !== 'signed_out',
  });
  const held = open ? mark : null;
  const rows = held?.rows ?? (open ? suggestionRows(value, recentSearches, suggestions) : []);
  const shown = rows.length > 0;
  const activeIndex = held?.index ?? -1;

  const close = useCallback(() => {
    setOpenFor(null);
    setMark(null);
  }, []);

  /** Opens the list, or keeps it open, with no row marked. */
  const openList = () => {
    setOpenFor(providerId);
    setMark(null);
  };

  const pick = (text: string) => {
    close();
    onSubmit(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // While an input method composes, the key is its own.
    if (isComposingKey(e.nativeEvent)) {
      // Escape must not reach the app's hotkeys either, which would leave the field.
      if (e.key === 'Escape') e.stopPropagation();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      // With a modifier the arrows select text.
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      setOpenFor(providerId);
      const list = open ? rows : suggestionRows(value, recentSearches, []);
      // No list to move in: the caret moves as in any field.
      if (list.length === 0) return;
      e.preventDefault();
      // The marked row steps through the list and "none" (the typed text), wrapping around.
      const positions = list.length + 1;
      const next = ((activeIndex + 1 + (e.key === 'ArrowDown' ? 1 : -1) + positions) % positions) - 1;
      setMark(next < 0 ? null : { rows: list, index: next });
      return;
    }
    if (e.key === 'Enter' && activeIndex >= 0) {
      e.preventDefault();
      pick(rows[activeIndex].text);
      return;
    }
    // An open list takes the first Escape itself (`Popover`); this one clears the search.
    if (e.key !== 'Escape' || !canClear) return;
    e.preventDefault();
    e.stopPropagation();
    close();
    onClear();
  };

  return (
    <div
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <Popover
        role="none"
        open={shown}
        onClose={close}
        rootClassName="flex w-full"
        className="w-full p-0"
        trigger={
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              close();
              onSubmit();
            }}
            className="relative w-full"
          >
            <Search size={18} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-fg-muted" />
            <TextField
              ref={inputRef}
              autoFocus
              value={value}
              onChange={(e) => {
                onChange(e.target.value);
                openList();
              }}
              onClick={openList}
              onKeyDown={handleKeyDown}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={shown}
              aria-controls={shown ? listId : undefined}
              aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
              autoComplete="off"
              // The first stop for focus that `Popover` hands back to its trigger.
              tabIndex={0}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchPlaceholder}
              disabled={disabled}
              className="h-12 rounded-xl pr-12 pl-11 text-md"
            />
            <span className="absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center">
              {isSearching ? (
                <Spinner size="md" label={copy.searching} className="mr-1.5" />
              ) : (
                canClear && (
                  <IconButton
                    size="sm"
                    label={copy.clearSearch}
                    onClick={() => {
                      close();
                      onClear();
                    }}
                  >
                    <X />
                  </IconButton>
                )
              )}
            </span>
          </form>
        }
      >
        {/* A press inside keeps focus in the field, or the list would close before the click. */}
        <div onMouseDown={(e) => e.preventDefault()} className="flex flex-col gap-0.5 p-1.5">
          {value.trim() === '' && (
            <div className="flex items-center justify-between gap-2 pl-3">
              <span className="label-caps text-fg-muted">{copy.recentSearches}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  // The button goes away with the list, so focus returns to the field first.
                  inputRef.current?.focus();
                  clearRecentSearches();
                  close();
                }}
              >
                {copy.clearRecentSearches}
              </Button>
            </div>
          )}
          <div role="listbox" id={listId} aria-label={copy.suggestionsLabel} className="flex flex-col gap-0.5">
            {rows.map((row, index) => (
              <MenuItem
                key={row.text}
                option
                id={`${listId}-${index}`}
                tabIndex={-1}
                aria-selected={index === activeIndex}
                icon={
                  row.recent ? (
                    <span role="img" aria-label={copy.recentSearch} className="flex">
                      <History size={15} />
                    </span>
                  ) : (
                    <Search size={15} aria-hidden="true" />
                  )
                }
                onClick={() => pick(row.text)}
              >
                {row.text}
              </MenuItem>
            ))}
          </div>
        </div>
      </Popover>
    </div>
  );
}
