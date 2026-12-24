import React, { useMemo, useRef, useState } from 'react';
import { Search } from '../ui/icons';
import { useLibraryFacets } from '../../hooks/useLibraryFacets';
import { useFontDelta } from '../../hooks/useTypography';
import { useVirtualScroll } from '../../hooks/useVirtualScroll';
import type { Translations } from '../../i18n';
import type { FacetColumn as FacetCounts, FacetSelection } from '../../types/library';
import { growRowHeight } from '../../utils/typography';
import { decadeLabel } from '../../views/library/sections/libraryFilterModel';
import { Card, TextField } from '../ui';

export interface FacetAlbum {
  id: number;
  title: string;
  year?: number | null;
}

type FacetKey = keyof FacetSelection;
type FacetValue = string | number;

export interface FacetsFilterPaneProps {
  albums: readonly FacetAlbum[];
  /** The tracks are counted again whenever it changes. */
  libraryVersion?: number;
  selected: FacetSelection;
  onSelect: (patch: Partial<FacetSelection>) => void;
  loc: Translations;
}

interface FacetDef {
  key: FacetKey;
  heading: string;
  searchPlaceholder: string;
  labelOf: (value: FacetValue) => string;
  /** Newest or largest first instead of A to Z. */
  descending?: boolean;
  /** Hidden while no track has a value for it. */
  optional?: boolean;
}

/** Height (px) of a row at the default font size. */
const ROW_HEIGHT_PX = 24;

const NOT_COUNTED: FacetCounts = { in_library: false, total: 0, values: [] };

const collator = new Intl.Collator(undefined, { numeric: true });

const facetRow =
  'flex w-full shrink-0 items-center justify-between gap-1.5 rounded-md px-2 text-left text-xs text-fg-secondary hover:bg-white/5 hover:text-fg aria-pressed:bg-accent-purple/35 aria-pressed:font-semibold aria-pressed:text-fg';

/**
 * One facet column: heading with the value count, a search field and the selectable values, of
 * which only the ones near the visible part are rendered.
 */
function FacetColumn({ def, counts, selected, allLabel, onSelect }: {
  def: FacetDef;
  counts: FacetCounts;
  selected: FacetValue | null;
  allLabel: string;
  onSelect: (value: FacetValue | null) => void;
}) {
  const [search, setSearch] = useState('');
  const entries = useMemo(() => {
    const list = counts.values.map(([value, count]) => ({ value, count, label: def.labelOf(value) }));
    // The selection stays listed even when the other columns leave it no tracks.
    if (selected !== null && !list.some((entry) => entry.value === selected)) {
      list.push({ value: selected, count: 0, label: def.labelOf(selected) });
    }
    list.sort((a, b) => collator.compare(a.label, b.label));
    return def.descending ? list.reverse() : list;
  }, [counts, def, selected]);
  const query = search.trim().toLowerCase();
  const visible = useMemo(
    () => (query ? entries.filter((entry) => entry.label.toLowerCase().includes(query)) : entries),
    [entries, query],
  );

  const scrollerRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const height = growRowHeight(ROW_HEIGHT_PX, useFontDelta(), 1.5);
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } = useVirtualScroll({
    itemCount: visible.length,
    itemHeight: height,
    containerRef: scrollerRef,
    tableRef: rowsRef,
  });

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
      <div ref={scrollerRef} role="group" aria-label={def.heading} className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
        <button type="button" data-stationary aria-pressed={selected === null} onClick={() => onSelect(null)} style={{ height }} className={facetRow}>
          <span className="truncate">{allLabel}</span>
          <span className="font-mono opacity-70">{counts.total}</span>
        </button>
        <div ref={rowsRef} style={{ paddingTop: topSpacerHeight, paddingBottom: bottomSpacerHeight }}>
          {visible.slice(startIndex, endIndex).map(({ value, label, count }) => (
            <button
              key={value}
              type="button"
              data-stationary
              aria-pressed={selected === value}
              onClick={() => onSelect(value === selected ? null : value)}
              style={{ height }}
              className={facetRow}
            >
              <span className="truncate">{label}</span>
              <span className="font-mono opacity-70">{count}</span>
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}

/**
 * Facet columns that narrow the track list. Every column counts the tracks the other columns leave,
 * so the order of picking does not matter.
 */
export const FacetsFilterPane: React.FC<FacetsFilterPaneProps> = ({ albums, libraryVersion, selected, onSelect, loc }) => {
  const facets = useLibraryFacets(selected, libraryVersion);
  const defs = useMemo<FacetDef[]>(() => {
    const albumById = new Map(albums.map((album) => [album.id, album]));
    const f = loc.facetsFilter;
    return [
      { key: 'genre', heading: loc.library.sortGenre, searchPlaceholder: f.search, labelOf: String, optional: true },
      { key: 'artist', heading: loc.library.sortArtist, searchPlaceholder: f.searchArtist, labelOf: String },
      {
        key: 'album',
        heading: loc.library.sortAlbum,
        searchPlaceholder: f.searchAlbum,
        labelOf: (id) => {
          const album = albumById.get(Number(id));
          if (!album) return `#${id}`;
          return album.year ? `${album.title} (${album.year})` : album.title;
        },
      },
      { key: 'composer', heading: loc.library.sortComposer, searchPlaceholder: f.searchComposer, labelOf: String, optional: true },
      { key: 'format', heading: loc.library.format, searchPlaceholder: f.search, labelOf: String },
      {
        key: 'decade',
        heading: loc.library.decade,
        searchPlaceholder: f.search,
        labelOf: (decade) => decadeLabel(Number(decade)),
        descending: true,
        optional: true,
      },
    ];
  }, [albums, loc]);

  return (
    <section aria-label={loc.facetsFilter.title} className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(42),1fr))] gap-2">
      {defs
        .filter((def) => !def.optional || selected[def.key] !== null || facets?.[def.key].in_library)
        .map((def) => (
          <FacetColumn
            key={def.key}
            def={def}
            counts={facets?.[def.key] ?? NOT_COUNTED}
            selected={selected[def.key]}
            allLabel={loc.facetsFilter.all}
            onSelect={(value) => onSelect({ [def.key]: value })}
          />
        ))}
    </section>
  );
};
