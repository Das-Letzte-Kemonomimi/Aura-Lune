import { useEffect, useState } from 'react';
import { Zap } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type { AnalysisCapabilities } from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { Callout, Card, SectionHeader } from '../ui';
import { AiModelList } from '../common/AiModelList';

/** The compute device and the AI models. */
export function ModelManagerPanel({ currentLang }: { currentLang: Language }) {
  const t = getTranslations(currentLang);
  const [capabilities, setCapabilities] = useState<AnalysisCapabilities | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<AnalysisCapabilities>('get_analysis_capabilities')
      .then(setCapabilities)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  return (
    <div className="flex size-full flex-col gap-4 overflow-y-auto p-1">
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
            tone={capabilities.gpu_available ? 'green' : 'amber'}
            title={
              <span className="flex items-center gap-2">
                {t.aiModels.device}
                <span className="font-mono text-fg">{capabilities.acceleration_provider}</span>
              </span>
            }
            description={capabilities.gpu_available ? t.aiModels.gpuDetected : t.aiModels.cpuDetected}
          />
        </Card>
      )}

      <AiModelList loc={t} title={t.aiModels.availableModels} />
    </div>
  );
}
