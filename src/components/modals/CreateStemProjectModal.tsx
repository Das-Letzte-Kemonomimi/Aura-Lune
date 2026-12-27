import React, { useEffect, useId, useState } from 'react';
import {
  Layers,
  HardDrive,
  Play,
  Music,
} from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type { ModelPackInfo, StemProject } from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { Badge, Button, Callout, Card, FieldLabel, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner, TextField } from '../ui';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';

/** `BUILT_IN_STEM_ENGINE_ID` in the audio engine: the only separation that exists. */
const BUILT_IN_ENGINE_ID = 'pack_dsp_cascade';

interface CreateStemProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  track?: {
    id: number;
    title: string;
    artist?: string;
  } | null;
  trackId?: number;
  trackTitle?: string;
  trackArtist?: string;
  onProjectCreated: (projectId: number) => void;
  currentLang?: Language;
}

export const CreateStemProjectModal: React.FC<CreateStemProjectModalProps> = ({
  isOpen,
  onClose,
  track,
  trackId,
  trackTitle,
  trackArtist,
  onProjectCreated,
  currentLang = 'en',
}) => {
  const t = getTranslations(currentLang);
  const effectiveTrackId = track?.id ?? trackId ?? 0;
  const effectiveTrackTitle = track?.title ?? trackTitle ?? t.stems.modalTrackDefault;
  const effectiveTrackArtist = track?.artist ?? trackArtist ?? t.stems.artistDefault;

  const titleId = useId();
  const nameId = useId();
  const [engines, setEngines] = useState<ModelPackInfo[]>([]);
  const [projectTitle, setProjectTitle] = useState<string>(`${effectiveTrackTitle} (${t.stems.title})`);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    setProjectTitle(`${effectiveTrackTitle} (${t.stems.title})`);
    setError(null);

    const loadData = async () => {
      try {
        setEngines(await invoke<ModelPackInfo[]>('list_model_packs'));
      } catch (err: unknown) {
        console.error('Failed to fetch the separation engines:', errorMessage(err));
      }
    };

    void loadData();
  }, [isOpen, effectiveTrackTitle, t.stems.title]);

  if (!isOpen) return null;

  const resultingStems = engines.flatMap((engine) => engine.unlocked_stems);

  const handleCreate = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      const project = await invoke<StemProject>('create_stem_project', {
        trackId: effectiveTrackId,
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
        subtitle={`${effectiveTrackTitle} • ${effectiveTrackArtist}`}
        icon={<Layers size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      <ModalBody className="flex flex-col gap-5">
        {/* No library track: nothing is playing, or what plays is a stream. */}
        {!effectiveTrackId && <Callout tone="amber">{t.common.needsLocalFile}</Callout>}
        <StemLimitNotice trackId={effectiveTrackId} separated={false} t={t} />
        {error && <Callout tone="danger" className="text-sm text-accent-red">{error}</Callout>}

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
          <h3 className="label-caps mb-2">{fmt(t.stems.outputTracks, String(resultingStems.length))}</h3>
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
          <span>{fmt(t.stems.diskSpace, String(Math.round(resultingStems.length * 8.5)))}</span>
        </Card>
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose} disabled={isSubmitting}>
          {t.common.cancel}
        </Button>
        <Button variant="primary" onClick={handleCreate} disabled={isSubmitting || !projectTitle.trim() || !effectiveTrackId}>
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
};
