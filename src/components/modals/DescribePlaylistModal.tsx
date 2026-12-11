import React, { useId } from 'react';
import type { Translations } from '../../i18n';
import { useDescribePlaylist } from '../../hooks/useDescribePlaylist';
import { SOUND_MODEL_ID, TEXT_MODEL_ID, openModelSettings } from '../../state/modelSettings';
import type { DescribedPlaylist } from '../../types/discovery';
import { fmt } from '../../utils/fmt';
import {
  Button,
  Callout,
  Card,
  EmptyState,
  FieldLabel,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  Spinner,
  TextField,
} from '../ui';
import { Play, Save, Sparkles } from '../ui/icons';

export interface DescribePlaylistModalProps {
  loc: Translations;
  showMessage: (message: string, isError?: boolean) => void;
  onClose: () => void;
}

/** What the sound words could not do, if anything, and the model that would fix it. */
function soundNote(result: DescribedPlaylist, loc: Translations): { text: string; modelId: string } | null {
  if (result.sound === 'no_model') return { text: loc.describe.noModel, modelId: TEXT_MODEL_ID };
  if (result.sound === 'no_analysis') return { text: loc.describe.noAnalysis, modelId: SOUND_MODEL_ID };
  return null;
}

export const DescribePlaylistModal: React.FC<DescribePlaylistModalProps> = ({ loc, showMessage, onClose }) => {
  const titleId = useId();
  const inputId = useId();
  const { description, setDescription, result, busy, saved, error, find, play, save } = useDescribePlaylist();
  const note = result ? soundNote(result, loc) : null;
  const count = result?.tracks.length ?? 0;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void find();
  };

  const handlePlay = async () => {
    if (await play()) onClose();
  };

  const handleOpenModel = (modelId: string) => {
    // This dialog sits above Settings, so it makes way first.
    onClose();
    openModelSettings(modelId);
  };

  const handleSave = async () => {
    const name = await save();
    if (name !== null) showMessage(fmt(loc.describe.saved, name));
  };

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.describe.title}
        subtitle={loc.describe.subtitle}
        icon={<Sparkles size={20} />}
        tone="purple"
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        <form className="flex flex-col gap-1.5" onSubmit={handleSubmit}>
          <FieldLabel htmlFor={inputId}>{loc.describe.label}</FieldLabel>
          <div className="flex gap-2">
            <TextField
              id={inputId}
              className="flex-1"
              value={description}
              maxLength={300}
              placeholder={loc.describe.placeholder}
              onChange={(event) => setDescription(event.target.value)}
              autoFocus
            />
            <Button type="submit" variant="primary" disabled={busy || !description.trim()}>
              {busy ? <Spinner size="sm" /> : <Sparkles />}
              {loc.describe.find}
            </Button>
          </div>
          <p className="text-xs text-fg-muted">{loc.describe.hint}</p>
        </form>

        {error !== null && (
          <Callout tone="danger" role="alert">
            {fmt(loc.describe.error, error)}
          </Callout>
        )}
        {note && (
          <Callout tone="amber">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{note.text}</span>
              <Button size="sm" onClick={() => handleOpenModel(note.modelId)}>
                {loc.tools.openSettings}
              </Button>
            </div>
          </Callout>
        )}
        {result && count === 0 && <EmptyState title={loc.describe.nothing} />}

        {result && count > 0 && (
          <Card padding="sm" className="flex flex-col gap-2">
            <p className="text-xs text-fg-muted" role="status">
              {fmt(loc.describe.found, count)}
              {result.filters.length > 0 && ` · ${fmt(loc.describe.filters, result.filters.join(', '))}`}
            </p>
            <ol className="flex flex-col gap-1">
              {result.tracks.map((track) => (
                <li key={track.id} className="truncate text-sm text-fg" title={`${track.title} — ${track.artist}`}>
                  {track.title} <span className="text-fg-muted">— {track.artist}</span>
                </li>
              ))}
            </ol>
          </Card>
        )}
      </ModalBody>

      <ModalFooter>
        <Button variant="ghost" disabled={count === 0 || saved} onClick={() => void handleSave()}>
          <Save />
          {loc.describe.save}
        </Button>
        <Button variant="primary" disabled={count === 0} onClick={() => void handlePlay()}>
          <Play />
          {loc.describe.play}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
