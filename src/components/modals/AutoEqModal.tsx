import React, { useId, useState } from 'react';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import { Headphones } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import type { AutoEqProfile } from '../../utils/autoEqDatabase';
import { ModalHeader, ModalShell, SegmentedControl } from '../ui';
import { AutoEqBuiltInPane } from './auto-eq/AutoEqBuiltInPane';
import { AutoEqOnlinePane } from './auto-eq/AutoEqOnlinePane';
import type { AppliedSettings } from './auto-eq/autoEqPane';

interface AutoEqModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentBands?: number[];
  onApplyProfile: (bands: number[], preampDb: number, profileName: string) => void;
  onResetFlat: () => void;
  currentLang?: Language;
}

type Scope = 'built-in' | 'online';

export const AutoEqModal: React.FC<AutoEqModalProps> = ({ onClose, onApplyProfile, onResetFlat, currentLang = 'pl' }) => {
  const loc = getTranslations(currentLang);
  const titleId = useId();

  const [scope, setScope] = useState<Scope>('built-in');
  const [applyPreamp, setApplyPreamp] = useState(true);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const [matchEngine, setMatchEngine] = usePersistedState('auralune_autoeq_match_engine', true, { parse: parseBoolean });

  const handleApply = (profile: AutoEqProfile, settings: AppliedSettings) => {
    onApplyProfile([...settings.bands], applyPreamp ? settings.preampDb : 0, profile.name);
    setAppliedId(profile.id);
  };

  const pane = {
    loc,
    applyPreamp,
    onApplyPreampChange: setApplyPreamp,
    matchEngine,
    onMatchEngineChange: setMatchEngine,
    appliedId,
    onApply: handleApply,
    onResetFlat: () => {
      onResetFlat();
      setAppliedId(null);
    },
  };

  return (
    <ModalShell onClose={onClose} layer="tool" size="2xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.autoEq.title}
        subtitle={loc.autoEq.subtitle}
        icon={<Headphones size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <div className="flex shrink-0 items-center gap-3 border-b border-line px-6 py-2">
        <SegmentedControl
          size="sm"
          label={loc.autoEq.scopeLabel}
          items={[
            { value: 'built-in' as Scope, label: loc.autoEq.scopeBuiltIn },
            { value: 'online' as Scope, label: loc.autoEq.scopeOnline },
          ]}
          value={scope}
          onChange={setScope}
        />
      </div>

      {scope === 'built-in' ? <AutoEqBuiltInPane {...pane} /> : <AutoEqOnlinePane {...pane} language={currentLang} />}
    </ModalShell>
  );
};
