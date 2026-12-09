import React, { useMemo, useState } from 'react';
import { fmt } from '../../../utils/fmt';
import { Callout, Spinner } from '../../ui';
import { AutoEqFilters } from './AutoEqFilters';
import { AutoEqPreview } from './AutoEqPreview';
import { AutoEqProfileList } from './AutoEqProfileList';
import { NO_FILTERS, filterAutoEqProfiles, sourceOptions, topBrands, type AutoEqFilters as Filters } from './autoEqModel';
import type { AutoEqPaneProps } from './autoEqPane';
import { useBuiltInAutoEqProfiles } from './useAutoEqProfiles';

const NO_PROFILES: never[] = [];

/** The catalog that ships with the app: search it, preview a profile, apply it. Works offline. */
export const AutoEqBuiltInPane: React.FC<AutoEqPaneProps> = ({
  loc,
  applyPreamp,
  onApplyPreampChange,
  matchEngine,
  onMatchEngineChange,
  appliedId,
  onApply,
  onResetFlat,
}) => {
  const catalog = useBuiltInAutoEqProfiles();
  const allProfiles = catalog.status === 'ready' ? catalog.profiles : NO_PROFILES;

  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const brands = useMemo(() => topBrands(allProfiles), [allProfiles]);
  const sources = useMemo(() => sourceOptions(allProfiles), [allProfiles]);
  const visible = useMemo(() => filterAutoEqProfiles(allProfiles, filters), [allProfiles, filters]);
  const active = useMemo(() => visible.find((p) => p.id === selectedId) ?? visible[0] ?? null, [visible, selectedId]);

  return (
    <>
      <AutoEqFilters
        loc={loc}
        filters={filters}
        onChange={setFilters}
        brands={brands}
        sources={sources}
        onResetFlat={onResetFlat}
      />

      {catalog.status === 'loading' && (
        <div className="flex flex-1 items-center justify-center gap-3 py-16 text-fg-secondary" role="status">
          <Spinner /> {loc.autoEq.loading}
        </div>
      )}

      {catalog.status === 'error' && (
        <div className="px-6 py-6">
          <Callout tone="danger">{`${loc.autoEq.loadError} ${catalog.message}`}</Callout>
        </div>
      )}

      {catalog.status === 'ready' && (
        <>
          <div className="shrink-0 border-b border-line px-6 py-1.5 text-xs text-fg-muted">
            {fmt(loc.autoEq.modelCount, visible.length)}
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(0,1fr)] overflow-hidden">
            <AutoEqProfileList
              loc={loc}
              rows={visible}
              selectedId={active?.id ?? null}
              appliedId={appliedId}
              onSelect={setSelectedId}
              resetKey={`${filters.query}|${filters.form}|${filters.source}|${filters.brand}`}
            />
            <AutoEqPreview
              loc={loc}
              profile={active}
              applyPreamp={applyPreamp}
              onApplyPreampChange={onApplyPreampChange}
              matchEngine={matchEngine}
              onMatchEngineChange={onMatchEngineChange}
              onApply={onApply}
            />
          </div>
        </>
      )}
    </>
  );
};
