import React from 'react';
import { RotateCcw, Search, X } from '../../ui/icons';
import type { Translations } from '../../../i18n';
import { AUTO_EQ_FORMS } from '../../../utils/autoEqDatabase';
import { Button, Chip, IconButton, ScrollRow, SegmentedControl, Select, TextField } from '../../ui';
import { ALL, type AutoEqFilters as Filters } from './autoEqModel';

interface AutoEqFiltersProps {
  loc: Translations;
  filters: Filters;
  onChange: (next: Filters) => void;
  brands: readonly string[];
  sources: readonly string[];
  onResetFlat: () => void;
}

/** Search, headphone type, measurement source, brand chips and the "reset to flat" action. */
export const AutoEqFilters: React.FC<AutoEqFiltersProps> = ({ loc, filters, onChange, brands, sources, onResetFlat }) => {
  const formLabels: Record<(typeof AUTO_EQ_FORMS)[number], string> = {
    'over-ear': loc.autoEq.formOverEar,
    'in-ear': loc.autoEq.formInEar,
    earbud: loc.autoEq.formEarbud,
  };
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-3">
        <div className="min-w-55 flex-1">
          <TextField
            size="sm"
            icon={<Search size={16} />}
            aria-label={loc.autoEq.searchPlaceholder}
            placeholder={loc.autoEq.searchPlaceholder}
            value={filters.query}
            onChange={(e) => onChange({ ...filters, query: e.target.value })}
            endAction={
              filters.query && (
                <IconButton size="xs" label={loc.common.clear} onClick={() => onChange({ ...filters, query: '' })}>
                  <X />
                </IconButton>
              )
            }
          />
        </div>

        <SegmentedControl<Filters['form']>
          size="sm"
          label={loc.autoEq.typeFilterLabel}
          items={[
            { value: ALL, label: loc.autoEq.all },
            ...AUTO_EQ_FORMS.map((form) => ({ value: form, label: formLabels[form] })),
          ]}
          value={filters.form}
          onChange={(form) => onChange({ ...filters, form })}
        />

        <Select
          size="sm"
          aria-label={loc.autoEq.sourceFilterLabel}
          value={filters.source}
          options={[
            { value: ALL, label: loc.autoEq.allSources },
            ...sources.map((source) => ({ value: source, label: source })),
          ]}
          onChange={(source) => onChange({ ...filters, source })}
          className="w-44"
        />

        <Button size="sm" onClick={onResetFlat}>
          <RotateCcw /> {loc.autoEq.resetFlat}
        </Button>
      </div>

      {brands.length > 0 && (
        <ScrollRow
          role="group"
          aria-label={loc.autoEq.brandFilterLabel}
          currentKey={filters.brand}
          className="shrink-0 gap-1.5 border-b border-line bg-black/15 px-6 py-2"
        >
          {[ALL, ...brands].map((brand) => (
            <Chip
              key={brand}
              size="xs"
              pressed={filters.brand === brand}
              onClick={() => onChange({ ...filters, brand })}
              className="shrink-0"
            >
              {brand === ALL ? loc.autoEq.all : brand}
            </Chip>
          ))}
        </ScrollRow>
      )}
    </>
  );
};
