import React, { useId, useState } from 'react';
import { BookmarkPlus, ListMusic, Save } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { Button, FieldLabel, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../ui';

interface SaveQueueModalProps {
  currentLang?: Language;
  queueLength: number;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}

export const SaveQueueModal: React.FC<SaveQueueModalProps> = ({
  currentLang = 'pl',
  queueLength,
  onClose,
  onSave,
}) => {
  const [playlistName, setPlaylistName] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const id = useId();

  const loc = getTranslations(currentLang);

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = playlistName.trim();
    if (!trimmed || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await onSave(trimmed);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ModalShell onClose={onClose} layer="nested" size="sm" labelledBy={`${id}-title`}>
      <ModalHeader
        titleId={`${id}-title`}
        title={loc.queue.saveAsPlaylistTitle}
        subtitle={`${queueLength} ${loc.library.tracks} ${loc.queue.inCurrentQueue}`}
        icon={<BookmarkPlus size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
        <ModalBody>
          <div>
            <FieldLabel htmlFor={`${id}-name`}>{loc.queue.newPlaylistName}</FieldLabel>
            <TextField
              id={`${id}-name`}
              autoFocus
              icon={<ListMusic size={16} />}
              placeholder={loc.queue.playlistNamePlaceholder}
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
            />
          </div>
        </ModalBody>

        <ModalFooter>
          <Button onClick={onClose}>{loc.common.cancel}</Button>
          <Button type="submit" variant="primary" disabled={!playlistName.trim()} busy={isSubmitting}>
            <Save />
            {loc.queue.savePlaylist}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
};
