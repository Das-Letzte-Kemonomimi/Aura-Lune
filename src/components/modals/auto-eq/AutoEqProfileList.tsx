import React, { useEffect, useRef } from 'react';
import { Check, ChevronRight, Headphones } from '../../ui/icons';
import type { Translations } from '../../../i18n';
import { useFontDelta } from '../../../hooks/useTypography';
import { useVirtualScroll } from '../../../hooks/useVirtualScroll';
import type { AutoEqProfile } from '../../../utils/autoEqDatabase';
import { growRowHeight } from '../../../utils/typography';
import { Badge, EmptyState, OptionCard } from '../../ui';

const ROW_HEIGHT_PX = 54;
const ROW_GAP_PX = 6;

/** What a row shows: the built-in profiles and the online entries both fit. */
export type AutoEqRow = Pick<AutoEqProfile, 'id' | 'name' | 'source' | 'rig'>;

export interface AutoEqProfileListProps {
  loc: Translations;
  rows: readonly AutoEqRow[];
  selectedId: string | null;
  /** Id of the profile applied from this dialog, if any. */
  appliedId: string | null;
  onSelect: (id: string) => void;
  /** Changing this scrolls the list back to the top (new search or filter). */
  resetKey: string;
  /** Shown below the last row ("show more", a loading hint). */
  footer?: React.ReactNode;
}

/** Virtualized list: the catalog holds thousands of rows, only the visible ones are rendered. */
export const AutoEqProfileList: React.FC<AutoEqProfileListProps> = ({
  loc,
  rows,
  selectedId,
  appliedId,
  onSelect,
  resetKey,
  footer,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rowHeight = growRowHeight(ROW_HEIGHT_PX, useFontDelta(), 2);
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } = useVirtualScroll({
    itemCount: rows.length,
    itemHeight: rowHeight + ROW_GAP_PX,
    containerRef: scrollRef,
    overscan: 8,
  });

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [resetKey]);

  return (
    <div
      ref={scrollRef}
      role="group"
      aria-label={loc.autoEq.title}
      className="flex min-h-0 flex-col overflow-y-auto border-r border-line px-5 py-4"
    >
      {rows.length === 0 ? (
        <EmptyState icon={<Headphones size={28} />} title={loc.autoEq.noModels} />
      ) : (
        <>
          {topSpacerHeight > 0 && <div aria-hidden="true" className="shrink-0" style={{ height: topSpacerHeight }} />}
          {rows.slice(startIndex, endIndex).map((profile) => {
            const isSelected = profile.id === selectedId;
            return (
              <OptionCard
                key={profile.id}
                orientation="row"
                pressed={isSelected}
                onClick={() => onSelect(profile.id)}
                className="shrink-0 overflow-hidden py-0"
                style={{ height: rowHeight, marginBottom: ROW_GAP_PX }}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{profile.name}</span>
                  <span className="mt-0.5 block truncate text-xs text-fg-muted">
                    {profile.source}
                    {profile.rig ? ` • ${profile.rig}` : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {profile.id === appliedId && (
                    <Badge tone="green" size="xs">
                      <Check size={12} /> {loc.autoEq.active}
                    </Badge>
                  )}
                  <ChevronRight size={16} className={isSelected ? 'text-accent-purple' : 'text-fg-muted'} />
                </span>
              </OptionCard>
            );
          })}
          {bottomSpacerHeight > 0 && <div aria-hidden="true" className="shrink-0" style={{ height: bottomSpacerHeight }} />}
        </>
      )}
      {footer}
    </div>
  );
};
