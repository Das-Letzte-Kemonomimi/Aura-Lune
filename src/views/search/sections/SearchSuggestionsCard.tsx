import { useId } from 'react';
import { Search } from '../../../components/ui/icons';
import { Card, SettingRow } from '../../../components/ui';
import { ToggleSwitch } from '../../../components/common/ToggleSwitch';
import { useSuggestionsPreference } from '../../../hooks/useSearchSuggestions';
import type { SearchCopy } from '../searchCopy';

/** The switch for suggestions while typing, which send what is typed to the selected source. */
export function SearchSuggestionsCard({ copy }: { copy: SearchCopy }) {
  const id = useId();
  const [enabled, setEnabled] = useSuggestionsPreference();

  return (
    <Card padding="none" className="rounded-2xl">
      <SettingRow
        compact
        icon={<Search size={16} />}
        title={copy.suggestionsTitle}
        description={copy.suggestionsDesc}
        htmlFor={id}
        control={<ToggleSwitch id={id} label={copy.suggestionsTitle} checked={enabled} onChange={setEnabled} />}
      />
    </Card>
  );
}
