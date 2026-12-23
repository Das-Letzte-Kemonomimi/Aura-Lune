import { Button } from '../../../components/ui';
import { Save, X } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';

export interface ActiveFilter {
  id: string;
  label: string;
  clear: () => void;
}

export interface LibraryActiveFiltersProps {
  loc: Translations;
  filters: readonly ActiveFilter[];
  onClearAll: () => void;
  /** Left out when none of the filters can become a rule. */
  onSaveAsSmartPlaylist?: () => void;
}

/** The filters that narrow the list right now, each removable by itself. */
export function LibraryActiveFilters({ loc, filters, onClearAll, onSaveAsSmartPlaylist }: LibraryActiveFiltersProps) {
  if (filters.length === 0) return null;
  return (
    <div role="group" aria-label={loc.library.activeFilters} className="flex flex-wrap items-center gap-1.5">
      {filters.map(({ id, label, clear }) => (
        <Button key={id} variant="tinted" size="sm" onClick={clear} aria-label={fmt(loc.library.removeFilter, label)}>
          <span className="max-w-60 truncate">{label}</span> <X />
        </Button>
      ))}
      <Button variant="ghost" size="sm" onClick={onClearAll}>
        {loc.facetsFilter.clearFilters}
      </Button>
      {onSaveAsSmartPlaylist && (
        <Button variant="ghost" size="sm" onClick={onSaveAsSmartPlaylist}>
          <Save /> {loc.library.saveAsSmart}
        </Button>
      )}
    </div>
  );
}
