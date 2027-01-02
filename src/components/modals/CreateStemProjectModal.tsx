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
  LoadingBlock,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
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
  /** `null` until they are read. */
  const [engines, setEngines] = useState<ModelPackInfo[] | null>(null);
  const [projectTitle, setProjectTitle] = useState(`${trackTitle} (${t.stems.title})`);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<ModelPackInfo[]>('list_model_packs')
      .then(setEngines)
      .catch((err: unknown) => setError(errorMessage(err)));
  }, []);

  const resultingStems = (engines ?? []).flatMap((engine) => engine.unlocked_stems);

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
        title={t.stems.newProject}
        subtitle={`${trackTitle} · ${track?.artist ?? t.stems.artistDefault}`}
        icon={<Layers size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      <ModalBody>
        {!track && <Callout tone="amber">{t.common.needsLocalFile}</Callout>}
        <StemLimitNotice trackId={track?.id} separated={false} t={t} />
        {error && <Callout tone="danger">{error}</Callout>}

        {/* Project name */}
        <div>
          <FieldLabel htmlFor={nameId}>{t.stems.projectName}</FieldLabel>
          <TextField id={nameId} value={projectTitle} onChange={(e) => setProjectTitle(e.target.value)} />
        </div>

        {engines === null && !error && <LoadingBlock label={t.common.loading} />}
        {engines !== null && (
          <>
            <div>
              <h3 className="label-caps mb-2">{t.stems.separationMethod}</h3>
              <div className="flex flex-col gap-2.5">
                {engines.map((engine) => (
                  <Card key={engine.id} variant="inset" padding="row">
                    <div className="text-ui font-semibold text-fg">{engine.name}</div>
                    <p className="mt-1 text-xs text-fg-secondary">
                      {(t.aiModels.packs as Record<string, string>)[engine.id] ?? engine.description}
                    </p>
                  </Card>
                ))}
              </div>
            </div>

            <div>
              <h3 className="label-caps mb-2">{fmt(t.stems.outputTracks, resultingStems.length)}</h3>
              <div className="flex flex-wrap gap-1.5">
                {resultingStems.map((stem) => (
                  <Badge size="md" key={stem} className="gap-1.5">
                    <Music size={16} />
                    {stem}
                  </Badge>
                ))}
              </div>
              <p className="mt-2 flex items-center gap-2 text-xs text-fg-muted">
                <HardDrive size={16} />
                {fmt(t.stems.diskSpace, Math.round(resultingStems.length * 8.5))}
              </p>
            </div>
          </>
        )}
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose} disabled={isSubmitting}>
          {t.common.cancel}
        </Button>
        <Button
          variant="primary"
          onClick={handleCreate}
          busy={isSubmitting}
          disabled={!projectTitle.trim() || !track}
        >
          <Play fill="currentColor" />
          {t.stems.createAndMix}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
}
