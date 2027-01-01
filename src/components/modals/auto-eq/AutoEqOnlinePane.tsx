import React, { useMemo, useState } from 'react';
import { Download, Headphones, RefreshCw } from '../../ui/icons';
import { fmt } from '../../../utils/fmt';
import { Button, Callout, EmptyState, LoadingBlock } from '../../ui';
import { AutoEqFilters } from './AutoEqFilters';
import { AutoEqPreview } from './AutoEqPreview';
import { AutoEqProfileList, type AutoEqRow } from './AutoEqProfileList';
import { NO_FILTERS } from './autoEqModel';
import type { AutoEqPaneProps } from './autoEqPane';
import { onlineEntryId, useOnlineAutoEq, useOnlineProfile } from './useOnlineAutoEq';

const NO_BRANDS: string[] = [];

interface AutoEqOnlinePaneProps extends AutoEqPaneProps {
  /** Locale used to print the date of the last download. */
  language: string;
}

/**
 * The AutoEq catalog downloaded on request. Nothing is fetched until the user clicks "Load online
 * catalog"; after that the list is kept on disk and searched offline, and each profile is
 * downloaded once, when it is selected.
 */
export const AutoEqOnlinePane: React.FC<AutoEqOnlinePaneProps> = ({
  loc,
  language,
  onResetFlat,
  ...pane
}) => {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const catalog = useOnlineAutoEq(filters);
  const { status, entries } = catalog;

  const rows = useMemo<AutoEqRow[]>(
    () => entries.map((entry) => ({ id: onlineEntryId(entry), name: entry.name, source: entry.source, rig: entry.rig })),
    [entries],
  );
  const selectedEntry = entries.find((entry) => onlineEntryId(entry) === selectedId) ?? entries.at(0) ?? null;
  const profile = useOnlineProfile(selectedEntry);

  if (status === null) {
    return catalog.error ? (
      <div className="px-6 py-6">
        <Callout tone="danger">{catalog.error}</Callout>
      </div>
    ) : (
      <LoadingBlock label={loc.autoEq.loading} />
    );
  }

  if (!status.cached) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-10 py-14 text-center">
        <EmptyState
          icon={<Download />}
          title={loc.autoEq.onlineTitle}
          description={loc.autoEq.onlineIntro}
          action={
            <Button variant="primary" size="lg" busy={catalog.refreshing} onClick={() => void catalog.refresh()}>
              <Download /> {loc.autoEq.onlineLoad}
            </Button>
          }
        />
        {catalog.error && <Callout tone="danger">{`${loc.autoEq.onlineOffline} ${catalog.error}`}</Callout>}
      </div>
    );
  }

  const updated = status.fetched_at_secs ? new Date(status.fetched_at_secs * 1000).toLocaleDateString(language) : '';

  return (
    <>
      <AutoEqFilters
        loc={loc}
        filters={filters}
        onChange={setFilters}
        brands={NO_BRANDS}
        sources={status.sources}
        onResetFlat={onResetFlat}
      />

      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-1.5 text-xs text-fg-muted tabular-nums">
        <span>{fmt(loc.autoEq.modelCount, catalog.total)}</span>
        <span>{fmt(loc.autoEq.onlineUpdated, updated)}</span>
        {status.stale && <span className="text-accent-amber">{loc.autoEq.onlineStale}</span>}
        <Button size="xs" className="ml-auto" busy={catalog.refreshing} onClick={() => void catalog.refresh()}>
          <RefreshCw /> {loc.autoEq.onlineRefresh}
        </Button>
      </div>

      {catalog.error && (
        <div className="shrink-0 px-6 py-2">
          <Callout tone="danger">{`${loc.autoEq.onlineOffline} ${catalog.error}`}</Callout>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-[minmax(0,1fr)] overflow-hidden">
        <AutoEqProfileList
          loc={loc}
          rows={rows}
          selectedId={selectedEntry ? onlineEntryId(selectedEntry) : null}
          onSelect={setSelectedId}
          resetKey={`${filters.query}|${filters.form}|${filters.source}`}
          footer={
            catalog.hasMore ? (
              <Button size="sm" className="mt-2 shrink-0" busy={catalog.loadingList} onClick={catalog.loadMore}>
                {loc.autoEq.onlineLoadMore}
              </Button>
            ) : null
          }
        />

        {profile.status === 'ready' ? (
          <AutoEqPreview loc={loc} profile={profile.profile} {...pane} />
        ) : (
          <div className="flex items-center justify-center overflow-y-auto bg-ink/20 px-6 py-5">
            {profile.status === 'loading' && <LoadingBlock label={loc.autoEq.onlineProfileLoading} />}
            {profile.status === 'error' && (
              <Callout tone="danger">{`${loc.autoEq.onlineProfileError} ${profile.message}`}</Callout>
            )}
            {profile.status === 'idle' && <EmptyState icon={<Headphones />} title={loc.autoEq.noModels} />}
          </div>
        )}
      </div>
    </>
  );
};
