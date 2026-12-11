import { useEffect, useId, useState } from 'react';
import { Cpu, Zap } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type { AnalysisCapabilities } from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { Callout, Card, ModalBody, ModalHeader, ModalShell, SectionHeader } from '../ui';
import { AiModelList } from '../common/AiModelList';

export interface ModelManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  embedded?: boolean;
  currentLang?: Language;
}

export function ModelManagerModal({
  isOpen,
  onClose,
  embedded = false,
  currentLang = 'en',
}: ModelManagerModalProps) {
  const t = getTranslations(currentLang);
  const titleId = useId();
  const [capabilities, setCapabilities] = useState<AnalysisCapabilities | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let isMounted = true;
    invoke<AnalysisCapabilities>('get_analysis_capabilities')
      .then((caps) => {
        if (isMounted) setCapabilities(caps);
      })
      .catch((err: unknown) => {
        if (isMounted) setError(errorMessage(err));
      });
    return () => {
      isMounted = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const content = (
    <div className="flex w-full flex-col gap-4">
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}

      {/* Compute device */}
      {capabilities && (
        <Card padding="sm">
          <SectionHeader
            icon={<Zap size={18} />}
            tone={capabilities.hardware_acceleration ? 'green' : 'amber'}
            title={
              <span className="flex items-center gap-2">
                {t.aiModels.device}
                <span className="font-mono text-accent-pink">{capabilities.accelerator_device}</span>
              </span>
            }
            description={capabilities.hardware_acceleration ? t.aiModels.gpuDetected : t.aiModels.cpuDetected}
          />
        </Card>
      )}

      <AiModelList loc={t} title={t.aiModels.availableModels} />
    </div>
  );

  if (embedded) {
    return <div className="size-full overflow-y-auto p-1">{content}</div>;
  }

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.aiModels.title}
        subtitle={t.aiModels.subtitle}
        icon={<Cpu size={20} />}
        tone="purple"
        onClose={onClose}
        closeLabel={t.common.close}
      />
      <ModalBody>{content}</ModalBody>
    </ModalShell>
  );
}
