import { useCallback } from 'react';
import { Download, Trash2 } from '../ui/icons';
import type { Translations } from '../../i18n';
import { useAiModels, type AiModelError } from '../../hooks/useAiModels';
import { SOUND_MODEL_ID } from '../../state/modelSettings';
import type { AiModelInfo } from '../../types/analysis';
import { cn } from '../../utils/cn';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { Button, Callout, ConfirmButton, ProgressBar, SettingRow, SettingsGroup, Skeleton } from '../ui';
import { SoundAnalysisCard } from '../modals/SoundAnalysisCard';

interface AiModelListProps {
  loc: Translations;
  title: string;
  /** A model to scroll to and highlight, for a feature that sent the user here. */
  focusedId?: string | null;
}

function errorText({ during, message }: AiModelError, loc: Translations): string {
  if (during === 'download') return fmt(loc.aiModels.downloadError, message);
  if (during === 'delete') return fmt(loc.aiModels.deleteError, message);
  return message;
}

/** Size of everything a model downloads, in whole MB. */
function sizeInMb(model: AiModelInfo): string {
  const bytes = (model.companions ?? []).reduce((sum, file) => sum + file.file_size, model.file_size);
  return toMegabytes(bytes);
}

/** The AI models with download and remove, plus the sound analysis once its model is there. */
export function AiModelList({ loc, title, focusedId }: AiModelListProps) {
  const { models, downloads, error, download, remove } = useAiModels();

  const scrollHere = useCallback((node: HTMLDivElement | null) => {
    node?.scrollIntoView({ block: 'center' });
  }, []);

  return (
    <div className="flex flex-col gap-5">
      {error && <Callout tone="danger">{errorText(error, loc)}</Callout>}

      {models?.some((m) => m.id === SOUND_MODEL_ID && m.is_installed) && <SoundAnalysisCard loc={loc} />}

      <SettingsGroup label={title}>
        {!models && !error && (
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        )}

        {models?.filter((m) => m.is_installed || m.download_url).map((model) => {
          const progress = downloads[model.id];
          const size = sizeInMb(model);
          const focused = model.id === focusedId;
          return (
            <div
              key={model.id}
              ref={focused ? scrollHere : undefined}
              aria-current={focused || undefined}
              data-testid={`ai-model-${model.id}`}
              className={cn('first:rounded-t-xl last:rounded-b-xl', focused && 'bg-accent-purple/15')}
            >
              <SettingRow
                compact
                title={model.name}
                description={
                  <>
                    {model.download_url
                      ? ((loc.aiModels.catalog as Record<string, string>)[model.id] ?? model.description)
                      : loc.aiModels.unusedModel}
                    {model.is_installed && (
                      <span className="block">{`${loc.aiModels.installed} · ${fmt(loc.aiModels.sizeLabel, size)}`}</span>
                    )}
                  </>
                }
                control={
                  model.is_installed ? (
                    <ConfirmButton
                      iconLabel={loc.aiModels.deleteModel}
                      question={loc.aiModels.deleteConfirm}
                      confirmLabel={loc.aiModels.deleteModel}
                      cancelLabel={loc.common.cancel}
                      onConfirm={() => remove(model.id)}
                    >
                      <Trash2 />
                    </ConfirmButton>
                  ) : model.id in downloads ? (
                    <div className="flex w-35 flex-col gap-1">
                      <ProgressBar value={progress * 100} label={model.name} />
                      <span className="text-center font-mono text-xxs text-fg-secondary">
                        {fmt(loc.aiModels.downloading, String(Math.round(progress * 100)))}
                      </span>
                    </div>
                  ) : (
                    <Button size="sm" onClick={() => void download(model.id)}>
                      <Download />
                      {fmt(loc.aiModels.downloadBtn, size)}
                    </Button>
                  )
                }
              />
            </div>
          );
        })}
      </SettingsGroup>
    </div>
  );
}
