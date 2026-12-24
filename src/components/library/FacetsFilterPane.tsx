import React, { useMemo, useState } from 'react';
import { Search } from '../ui/icons';
import type { Translations } from '../../i18n';
import { splitTagValues } from '../../utils/tagValues';
import { artistsOf, type ArtistsByTrack } from '../../utils/trackArtists';
import { decadeLabel, decadeOf } from '../../views/library/sections/libraryFilterModel';
import { Card, TextField } from '../ui';

export interface FacetTrack {
  id: number;
  title: string;
  artist: string;
  album_artist?: string | null;
  composer?: string | null;
  genre?: string | null;
  year?: number | null;
  album_id?: number | null;
  format: string;
  duration_ms: number;
}

export interface FacetAlbum {
  id: number;
  title: string;
  album_artist: string;
  year?: number | null;
}

export interface FacetSelection {
  genre: string | null;
  artist: string | null;
  album: number | null;
  composer: string | null;
  format: string | null;
  decade: number | null;
}
type FacetKey = keyof FacetSelection;
type FacetValue = string | number;

export interface FacetsFilterPaneProps {
  tracks: readonly FacetTrack[];
  albums: readonly FacetAlbum[];
  /** Canonical artists; tracks missing here are listed under their artist tag. */
  artistsByTrack?: ArtistsByTrack;
  selected: FacetSelection;
  onSelect: (patch: Partial<FacetSelection>) => void;
  loc: Translations;
}

interface FacetDef {
  key: FacetKey;
  heading: string;
  searchPlaceholder: string;
  valuesOf: (track: FacetTrack) => readonly FacetValue[];
  labelOf: (value: FacetValue) => string;
  /** Newest or largest first instead of A to Z. */
  descending?: boolean;
  /** Hidden while no track has a value for it. */
  optional?: boolean;
}

const facetRow =
  'flex w-full shrink-0 justify-between gap-1.5 rounded-md px-2 py-1 text-left text-xs text-fg-secondary hover:bg-white/5 hover:text-fg aria-pressed:bg-accent-purple/35 aria-pressed:font-semibold aria-pressed:text-fg';

/** One facet column: heading with the value count, a search field and the selectable values. */
function FacetColumn({ def, tracks, selected, allLabel, onSelect }: {
  def: FacetDef;
  tracks: readonly FacetTrack[];
  selected: FacetValue | null;
  allLabel: string;
  onSelect: (value: FacetValue | null) => void;
}) {
  const [search, setSearch] = useState('');
  const entries = useMemo(() => {
    const counts = new Map<FacetValue, number>();
    // A track with several genres or composers counts once under each of them.
    for (const track of tracks) for (const value of def.valuesOf(track)) counts.set(value, (counts.get(value) ?? 0) + 1);
    // The selection stays listed even when the other columns leave it no tracks.
    if (selected !== null && !counts.has(selected)) counts.set(selected, 0);
    const list = [...counts].map(([value, count]) => ({ value, count, label: def.labelOf(value) }));
    list.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    return def.descending ? list.reverse() : list;
  }, [def, selected, tracks]);
  const query = search.trim().toLowerCase();
  const visible = query ? entries.filter((entry) => entry.label.toLowerCase().includes(query)) : entries;

  return (
    <Card padding="none" className="flex h-46 min-w-0 flex-col overflow-hidden">
      <div className="flex items-baseline justify-between gap-2 px-2.5 pt-2 text-xs font-semibold text-fg">
        <span className="truncate">{def.heading}</span>
        <span className="font-mono text-xxs text-fg-muted">{entries.length}</span>
      </div>
      <div className="p-1.5">
        <TextField
          size="sm"
          icon={<Search size={12} />}
          aria-label={def.searchPlaceholder}
          placeholder={def.searchPlaceholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div role="group" aria-label={def.heading} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-1">
        <button type="button" data-stationary aria-pressed={selected === null} onClick={() => onSelect(null)} className={facetRow}>
          <span className="truncate">{allLabel}</span>
          <span className="font-mono opacity-70">{tracks.length}</span>
        </button>
        {visible.map(({ value, label, count }) => (
          <button
            key={value}
            type="button"
            data-stationary
            aria-pressed={selected === value}
            onClick={() => onSelect(value === selected ? null : value)}
            className={facetRow}
          >
            <span className="truncate">{label}</span>
            <span className="font-mono opacity-70">{count}</span>
          </button>
        ))}
      </div>
    </Card>
  );
}

/**
 * Facet columns that narrow the track list. Every column counts the tracks the other columns leave,
 * so the order of picking does not matter.
 */
export const FacetsFilterPane: React.FC<FacetsFilterPaneProps> = ({ tracks, albums, artistsByTrack, selected, onSelect, loc }) => {
  const defs = useMemo<FacetDef[]>(() => {
    const albumById = new Map(albums.map((album) => [album.id, album]));
    const f = loc.facetsFilter;
    const present = <T extends FacetValue>(value: T | null | undefined): readonly T[] => (value ? [value] : []);
    return [
      { key: 'genre', heading: loc.library.sortGenre, searchPlaceholder: f.search, valuesOf: (t) => splitTagValues(t.genre), labelOf: String, optional: true },
      { key: 'artist', heading: loc.library.sortArtist, searchPlaceholder: f.searchArtist, valuesOf: (t) => artistsOf(t, artistsByTrack), labelOf: String },
      {
        key: 'album',
        heading: loc.library.sortAlbum,
        searchPlaceholder: f.searchAlbum,
        valuesOf: (t) => present(t.album_id),
        labelOf: (id) => {
          const album = albumById.get(Number(id));
          if (!album) return `#${id}`;
          return album.year ? `${album.title} (${album.year})` : album.title;
        },
      },
      { key: 'composer', heading: loc.library.sortComposer, searchPlaceholder: f.searchComposer, valuesOf: (t) => splitTagValues(t.composer), labelOf: String, optional: true },
      { key: 'format', heading: loc.library.format, searchPlaceholder: f.search, valuesOf: (t) => present(t.format.toUpperCase()), labelOf: String },
      {
        key: 'decade',
        heading: loc.library.decade,
        searchPlaceholder: f.search,
        valuesOf: (t) => present(decadeOf(t.year || (t.album_id ? albumById.get(t.album_id)?.year : null))),
        labelOf: (decade) => decadeLabel(Number(decade)),
        descending: true,
        optional: true,
      },
    ];
  }, [albums, artistsByTrack, loc]);

  const columns = useMemo(
    () =>
      defs
        .filter((def) => !def.optional || selected[def.key] !== null || tracks.some((track) => def.valuesOf(track).length > 0))
        .map((def) => {
          const others = defs.filter((other) => other.key !== def.key && selected[other.key] !== null);
          const left = others.length === 0
            ? tracks
            : tracks.filter((track) => others.every((other) => other.valuesOf(track).includes(selected[other.key] as FacetValue)));
          return { def, tracks: left };
        }),
    [defs, selected, tracks],
  );

  return (
    <section aria-label={loc.facetsFilter.title} className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(42),1fr))] gap-2">
      {columns.map(({ def, tracks: left }) => (
        <FacetColumn
          key={def.key}
          def={def}
          tracks={left}
          selected={selected[def.key]}
          allLabel={loc.facetsFilter.all}
          onSelect={(value) => onSelect({ [def.key]: value })}
        />
      ))}
    </section>
  );
};
