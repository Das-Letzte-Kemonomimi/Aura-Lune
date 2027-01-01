import { useId } from 'react';
import { FolderPlus } from '../ui/icons';
import { fmt } from '../../utils/fmt';
import { ModalBody, ModalHeader, ModalShell } from '../ui';
import { PlaylistPicker, type PlaylistPickerProps } from './PlaylistPicker';

export interface PlaylistSelectModalProps extends Omit<PlaylistPickerProps, 'onAdded'> {
  onClose: () => void;
  /** Title of the song when there is only one. */
  title?: string;
}

/** Adds songs to a playlist that exists or is created for them. */
export function PlaylistSelectModal({ onClose, title, ...picker }: PlaylistSelectModalProps) {
  const { loc, trackIds } = picker;
  const titleId = useId();
  return (
    <ModalShell onClose={onClose} layer="nested" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.playlists.addToTitle}
        subtitle={title ?? fmt(loc.playlists.addManySubtitle, String(trackIds.length))}
        icon={<FolderPlus size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />
      <ModalBody>
        <PlaylistPicker {...picker} onAdded={onClose} />
      </ModalBody>
    </ModalShell>
  );
}
