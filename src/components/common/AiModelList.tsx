import { useCallback, useState } from 'react';
import { CheckCircle2, Download, Trash2 } from '../ui/icons';
import type { Translations } from '../../i18n';
import { useAiModels, type AiModelError } from '../../hooks/useAiModels';
import { SOUND_MODEL_ID } from '../../state/modelSettings';
import type { AiModelInfo } from '../../types/analysis';
import { toMegabytes } from '../../utils/fileSizeFormat';
import { fmt } from '../../utils/fmt';
import { Badge, Button, Callout, Card, ConfirmDialog, IconButton, ProgressBar, Spinner } from '../ui';
import { SoundAnalysisCard } from '../modals/SoundAnalysisCard';

export interface AiModelListProps {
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
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const scrollHere = useCallback((node: HTMLDivElement | null) => {
    node?.scrollIntoView?.({ block: 'center' });
  }, []);

  const handleConfirmDelete = () => {
    if (!pendingDeleteId) return;
    setPendingDeleteId(null);
    void remove(pendingDeleteId);
  };

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <Callout tone="danger" role="alert">
          {errorText(error, loc)}
        </Callout>
      )}

      {models?.some((m) => m.id === SOUND_MODEL_ID && m.is_installed) && <SoundAnalysisCard loc={loc} />}

      <h3 className="label-caps mt-1">{title}</h3>

      {!models && !error && (
        <div className="flex justify-center p-8">
          <Spinner size="lg" />
        </div>
      )}

      {models?.filter((m) => m.is_installed || m.download_url).map((model) => {
        const progress = downloads[model.id];
        const size = sizeInMb(model);
        const focused = model.id === focusedId;
        return (
          <Card
            key={model.id}
            ref={focused ? scrollHere : undefined}
            padding="sm"
            highlight={focused && 'pink'}
            aria-current={focused || undefined}
            data-testid={`ai-model-${model.id}`}
            className="flex flex-wrap items-center justify-between gap-4"
          >
            <div className="flex max-w-130 flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold text-fg">{model.name}</span>
                <Badge tone="purple" size="xs">
                  {model.task_type}
                </Badge>
              </div>
              <p className="text-ui leading-snug text-fg-secondary">
                {model.download_url
                  ? ((loc.aiModels.catalog as Record<string, string>)[model.id] ?? model.description)
                  : loc.aiModels.unusedModel}
              </p>
              <div className="flex items-center gap-3 text-xs text-fg-muted">
                <span>{fmt(loc.aiModels.sizeLabel, size)}</span>
                {model.file_path.endsWith('.onnx') && <span>{loc.aiModels.formatLabel}</span>}
              </div>
            </div>

            {model.is_installed ? (
              <div className="flex items-center gap-2.5">
                <Badge size="md" tone="green" className="gap-1.5">
                  <CheckCircle2 size={14} />
                  {loc.aiModels.installed}
                </Badge>
                <IconButton
                  variant="secondary"
                  label={loc.aiModels.deleteWeightsTooltip}
                  onClick={() => setPendingDeleteId(model.id)}
                  className="text-accent-red"
                >
                  <Trash2 />
                </IconButton>
              </div>
            ) : progress !== undefined ? (
              <div className="flex w-35 flex-col gap-1">
                <ProgressBar value={progress * 100} label={model.name} />
                <span className="text-center font-mono text-xxs text-fg-secondary">
                  {fmt(loc.aiModels.downloading, String(Math.round(progress * 100)))}
                </span>
              </div>
            ) : (
              <Button variant="primary" onClick={() => void download(model.id)}>
                <Download />
                {fmt(loc.aiModels.downloadBtn, size)}
              </Button>
            )}
          </Card>
        );
      })}

      <ConfirmDialog
        open={pendingDeleteId !== null}
        onClose={() => setPendingDeleteId(null)}
        onConfirm={handleConfirmDelete}
        title={loc.aiModels.deleteWeightsTooltip}
        message={loc.aiModels.deleteConfirm}
        confirmLabel={loc.common.remove}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 size={18} />}
        layer="nested"
      />
    </div>
  );
}
