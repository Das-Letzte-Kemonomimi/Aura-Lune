import type React from 'react';
import { useId, useState } from 'react';
import { Copy, Edit2, Image, ListMusic, Pin, Plus, RotateCcw } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import {
  Button,
  FieldLabel,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  TextArea,
  TextField,
  ToggleCard,
} from '../../../components/ui';
import { PlaylistMosaicCover } from '../../../components/playlists/PlaylistMosaicCover';

export type PlaylistEditorMode =
  | { kind: 'create' }
  | { kind: 'edit'; playlist: Playlist }
  | { kind: 'duplicate'; playlist: Playlist };

interface PlaylistEditorModalProps {
  mode: PlaylistEditorMode | null;
  albumsById: ReadonlyMap<number, AlbumRecord>;
  loc: Translations;
  onClose: () => void;
  onCreate: (input: { name: string; description: string; pinned: boolean }) => Promise<number | null>;
  onUpdate: (playlistId: number, details: { name: string; description: string; pinned: boolean }) => Promise<boolean>;
  onDuplicate: (playlist: Playlist, newName: string) => Promise<number | null>;
  onPickCover: (playlistId: number) => Promise<void>;
  onClearCover: (playlistId: number) => Promise<void>;
}

/** What the dialog says for each of its tasks. */
const TASK_LABELS = {
  create: { Icon: Plus, title: 'createTitle', submit: 'create' },
  edit: { Icon: Edit2, title: 'editTitle', submit: null },
  duplicate: { Icon: Copy, title: 'duplicateTitle', submit: 'duplicate' },
} as const;

/** Unified dialog to create, edit details, manage custom cover / pin, or duplicate a playlist. */
export const PlaylistEditorModal: React.FC<PlaylistEditorModalProps> = ({ mode, ...props }) => {
  if (!mode) return null;
  // `mode` is a new object after each cover change: only another task or playlist starts over.
  const key = mode.kind === 'create' ? mode.kind : `${mode.kind}:${mode.playlist.id}`;
  return <PlaylistEditorForm key={key} mode={mode} {...props} />;
};

function initialFields(mode: PlaylistEditorMode, loc: Translations) {
  if (mode.kind === 'create') return { name: '', description: '', pinned: false };
  const { playlist } = mode;
  if (mode.kind === 'edit') return { name: playlist.name, description: playlist.description, pinned: playlist.pinned };
  return { name: fmt(loc.playlists.duplicateDefaultName, playlist.name), description: playlist.description, pinned: false };
}

const PlaylistEditorForm: React.FC<PlaylistEditorModalProps & { mode: PlaylistEditorMode }> = ({
  mode,
  albumsById,
  loc,
  onClose,
  onCreate,
  onUpdate,
  onDuplicate,
  onPickCover,
  onClearCover,
}) => {
  const titleId = useId();
  const nameId = useId();
  const descId = useId();

  const [initial] = useState(() => initialFields(mode, loc));
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [pinned, setPinned] = useState(initial.pinned);
  const [busy, setBusy] = useState(false);

  const sourcePlaylist = mode.kind === 'create' ? null : mode.playlist;
  const { Icon, title, submit } = TASK_LABELS[mode.kind];

  /** Whether the playlist was saved; the listener has been told why not. */
  const save = async (): Promise<boolean> => {
    switch (mode.kind) {
      case 'create':
        return (await onCreate({ name, description, pinned })) !== null;
      case 'edit':
        return onUpdate(mode.playlist.id, { name, description, pinned });
      case 'duplicate':
        return (await onDuplicate(mode.playlist, name)) !== null;
    }
  };

  const handleSubmit = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      if (await save()) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.playlists[title]}
        icon={<Icon size={18} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <form onSubmit={(e) => void handleSubmit(e)}>
        <ModalBody className="flex flex-col gap-4">
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <PlaylistMosaicCover
              size="md"
              coverUrls={sourcePlaylist?.cover_urls}
              coverAlbumIds={sourcePlaylist?.cover_album_ids}
              customCoverUrl={sourcePlaylist?.custom_cover_url}
              albumsById={albumsById}
              className="size-24 rounded-2xl"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <p className="text-xs text-fg-secondary">{loc.playlists.coverMosaicHint}</p>
              {mode.kind === 'edit' && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => void onPickCover(mode.playlist.id)}>
                    <Image size={14} /> {loc.playlists.changeCover}
                  </Button>
                  {mode.playlist.custom_cover_url && (
                    <Button size="sm" onClick={() => void onClearCover(mode.playlist.id)}>
                      <RotateCcw size={14} /> {loc.playlists.resetMosaic}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>

          <div>
            <FieldLabel htmlFor={nameId}>{loc.playlists.nameLabel}</FieldLabel>
            <TextField
              id={nameId}
              autoFocus
              placeholder={loc.playlists.namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          {mode.kind !== 'duplicate' && (
            <>
              <div>
                <FieldLabel htmlFor={descId}>{loc.playlists.descriptionLabel}</FieldLabel>
                <TextArea
                  id={descId}
                  rows={3}
                  placeholder={loc.playlists.descriptionPlaceholder}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <ToggleCard
                title={loc.playlists.pinToTop}
                icon={<Pin size={16} />}
                checked={pinned}
                onChange={setPinned}
              />
            </>
          )}
        </ModalBody>

        <ModalFooter>
          <Button onClick={onClose} disabled={busy}>
            {loc.common.cancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={!name.trim() || busy}
          >
            <ListMusic size={15} />
            {submit ? loc.playlists[submit] : loc.common.save}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
};
