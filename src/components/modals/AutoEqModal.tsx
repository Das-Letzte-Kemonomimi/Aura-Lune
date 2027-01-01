import React, { useId, useState } from 'react';
import { parseBoolean, usePersistedState } from '../../hooks/usePersistedState';
import { Headphones } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { ModalHeader, ModalShell, SegmentedControl } from '../ui';
import { AutoEqBuiltInPane } from './auto-eq/AutoEqBuiltInPane';
import { AutoEqOnlinePane } from './auto-eq/AutoEqOnlinePane';
import type { AutoEqPaneProps } from './auto-eq/autoEqPane';

interface AutoEqModalProps {
  onClose: () => void;
  onApplyProfile: (bands: number[], preampDb: number, profileName: string) => void | Promise<void>;
  onResetFlat: () => void;
  currentLang?: Language;
}

type Scope = 'built-in' | 'online';

export const AutoEqModal: React.FC<AutoEqModalProps> = ({ onClose, onApplyProfile, onResetFlat, currentLang = 'pl' }) => {
  const loc = getTranslations(currentLang);
  const titleId = useId();

  const [scope, setScope] = useState<Scope>('built-in');
  const [applyPreamp, setApplyPreamp] = useState(true);
  const [matchEngine, setMatchEngine] = usePersistedState('auralune_autoeq_match_engine', true, { parse: parseBoolean });

  const pane: AutoEqPaneProps = {
    loc,
    applyPreamp,
    onApplyPreampChange: setApplyPreamp,
    matchEngine,
    onMatchEngineChange: setMatchEngine,
    onApply: (profile, { bands, preampDb }) => onApplyProfile([...bands], applyPreamp ? preampDb : 0, profile.name),
    onResetFlat,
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
        <SegmentedControl<Scope>
          size="sm"
          label={loc.autoEq.scopeLabel}
          items={[
            { value: 'built-in', label: loc.autoEq.scopeBuiltIn },
            { value: 'online', label: loc.autoEq.scopeOnline },
          ]}
          value={scope}
          onChange={setScope}
        />
      </div>

      {scope === 'built-in' ? <AutoEqBuiltInPane {...pane} /> : <AutoEqOnlinePane {...pane} language={currentLang} />}
    </ModalShell>
  );
};
