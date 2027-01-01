import { useEffect, useId, useState } from 'react';
import { Layers, HardDrive, Play, Music } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type { ModelPackInfo, StemProject } from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { fmt } from '../../utils/fmt';
import type { TrackRecord } from '../../types/library';
import {
  Badge,
  Button,
  Callout,
  Card,
  FieldLabel,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  Spinner,
  TextField,
} from '../ui';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';

/** `BUILT_IN_STEM_ENGINE_ID` in the audio engine: the only separation that exists. */
const BUILT_IN_ENGINE_ID = 'pack_dsp_cascade';

interface CreateStemProjectModalProps {
  onClose: () => void;
  /** `null` when nothing plays, or what plays is a stream. */
  track: Pick<TrackRecord, 'id' | 'title' | 'artist'> | null;
  onProjectCreated: (projectId: number) => void;
  currentLang: Language;
}

export function CreateStemProjectModal({ onClose, track, onProjectCreated, currentLang }: CreateStemProjectModalProps) {
  const t = getTranslations(currentLang);
  const trackTitle = track?.title ?? t.stems.modalTrackDefault;
  const titleId = useId();
  const nameId = useId();
  const [engines, setEngines] = useState<ModelPackInfo[]>([]);
  const [projectTitle, setProjectTitle] = useState(`${trackTitle} (${t.stems.title})`);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<ModelPackInfo[]>('list_model_packs')
      .then(setEngines)
      .catch((err: unknown) => console.error('Failed to fetch the separation engines:', errorMessage(err)));
  }, []);

  const resultingStems = engines.flatMap((engine) => engine.unlocked_stems);

  const handleCreate = async () => {
    if (!track) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const project = await invoke<StemProject>('create_stem_project', {
        trackId: track.id,
        title: projectTitle,
        requestedPacks: [BUILT_IN_ENGINE_ID],
      });
      onProjectCreated(project.id);
      onClose();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.stems.title}
        subtitle={`${trackTitle} • ${track?.artist ?? t.stems.artistDefault}`}
        icon={<Layers size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      <ModalBody className="flex flex-col gap-5">
        {!track && <Callout tone="amber">{t.common.needsLocalFile}</Callout>}
        <StemLimitNotice trackId={track?.id} separated={false} t={t} />
        {error && (
          <Callout tone="danger" className="text-sm text-accent-red">
            {error}
          </Callout>
        )}

        {/* Project name */}
        <div>
          <FieldLabel htmlFor={nameId}>{t.stems.projectName}</FieldLabel>
          <TextField id={nameId} value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} />
        </div>

        {/* How the track is separated */}
        <div>
          <h3 className="label-caps mb-2.5">{t.stems.separationMethod}</h3>
          <div className="flex flex-col gap-2.5">
            {engines.map((engine) => (
              <Card key={engine.id} variant="inset" padding="row">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-fg">{engine.name}</span>
                  <Badge tone="purple" className="font-bold">{t.stems.builtInStft}</Badge>
                </div>
                <p className="mt-1 text-xs text-fg-secondary">
                  {(t.aiModels.packs as Record<string, string>)[engine.id] ?? engine.description}
                </p>
              </Card>
            ))}
          </div>
        </div>

        {/* Resulting stems preview */}
        <div>
          <h3 className="label-caps mb-2">{fmt(t.stems.outputTracks, resultingStems.length)}</h3>
          <div className="flex flex-wrap gap-1.5">
            {resultingStems.map((stem) => (
              <Badge size="md" key={stem} className="gap-1.5">
                <Music size={12} />
                {stem}
              </Badge>
            ))}
          </div>
        </div>

        {/* Estimated size */}
        <Card variant="inset" padding="row" className="flex items-center gap-2 text-ui text-fg-secondary">
          <HardDrive size={16} />
          <span>{fmt(t.stems.diskSpace, Math.round(resultingStems.length * 8.5))}</span>
        </Card>
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose} disabled={isSubmitting}>
          {t.common.cancel}
        </Button>
        <Button
          variant="primary"
          onClick={handleCreate}
          disabled={isSubmitting || !projectTitle.trim() || !track}
        >
          {isSubmitting ? (
            <>
              <Spinner size="sm" />
              {t.stems.creatingProject}
            </>
          ) : (
            <>
              <Play fill="currentColor" />
              {t.stems.createAndMix}
            </>
          )}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
