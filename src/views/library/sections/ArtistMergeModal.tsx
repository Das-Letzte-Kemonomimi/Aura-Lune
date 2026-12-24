import { useDeferredValue, useId, useMemo, useState } from 'react';
import { Button, EmptyState, ModalBody, ModalHeader, ModalShell, TextField } from '../../../components/ui';
import { Search, Users } from '../../../components/ui/icons';
import { isMergeableArtist } from '../../../hooks/useArtistMerges';
import type { Translations } from '../../../i18n';
import type { ArtistIndexEntry } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { normalizeStr } from '../../../utils/textNormalize';

/** Rows on screen at once; a longer list is narrowed with the search. */
const MAX_ROWS = 100;

export interface ArtistMergeModalProps {
  /** The artist that will be listed under the picked one. */
  name: string;
  artists: readonly ArtistIndexEntry[];
  isBusy: boolean;
  onPick: (into: string) => void;
  onClose: () => void;
  loc: Translations;
}

/** "Same artist as…": picks the artist that another one is merged into. */
export function ArtistMergeModal({ name, artists, isBusy, onPick, onClose, loc }: ArtistMergeModalProps) {
  const titleId = useId();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(normalizeStr(search.trim()));
  const matches = useMemo(
    () =>
      artists
        .filter((artist) => artist.name !== name && isMergeableArtist(artist.name) && normalizeStr(artist.name).includes(query))
        .slice(0, MAX_ROWS),
    [artists, name, query],
  );

  return (
    <ModalShell onClose={onClose} size="sm" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        icon={<Users size={20} />}
        title={loc.library.artistMerge.open}
        subtitle={name}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody className="flex flex-col gap-3">
        <p className="text-ui text-fg-secondary">{fmt(loc.library.artistMerge.hint, name)}</p>
        <TextField
          autoFocus
          icon={<Search size={14} />}
          aria-label={loc.library.artistMerge.search}
          placeholder={loc.library.artistMerge.search}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {matches.length === 0 ? (
          <EmptyState title={fmt(loc.library.artistMerge.empty, search.trim())} />
        ) : (
          <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {matches.map((artist) => (
              <Button
                key={artist.id}
                variant="ghost"
                disabled={isBusy}
                onClick={() => onPick(artist.name)}
                className="w-full shrink-0 justify-between gap-3"
              >
                <span className="min-w-0 truncate">{artist.name}</span>
                <span className="shrink-0 text-xs font-normal text-fg-muted">
                  {fmt(loc.library.artistTracksCount, String(artist.primary_track_ids.length + artist.other_track_ids.length))}
                </span>
              </Button>
            ))}
          </div>
        )}
      </ModalBody>
    </ModalShell>
  );
}
