import React, { useEffect, useId, useState } from 'react';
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

export interface PlaylistEditorModalProps {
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

/** Unified dialog to create, edit details, manage custom cover / pin, or duplicate a playlist. */
export const PlaylistEditorModal: React.FC<PlaylistEditorModalProps> = ({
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

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [pinned, setPinned] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!mode) return;
    if (mode.kind === 'create') {
      setName('');
      setDescription('');
      setPinned(false);
    } else if (mode.kind === 'edit') {
      setName(mode.playlist.name);
      setDescription(mode.playlist.description ?? '');
      setPinned(Boolean(mode.playlist.pinned));
    } else {
      setName(fmt(loc.playlists.duplicateDefaultName, mode.playlist.name));
      setDescription(mode.playlist.description ?? '');
      setPinned(false);
    }
  }, [mode, loc.playlists.duplicateDefaultName]);

  if (!mode) return null;

  const isDuplicate = mode.kind === 'duplicate';
  const isEdit = mode.kind === 'edit';
  const sourcePlaylist = mode.kind === 'create' ? null : mode.playlist;

  const heading =
    mode.kind === 'create'
      ? loc.playlists.createTitle
      : mode.kind === 'edit'
        ? loc.playlists.editTitle
        : loc.playlists.duplicateTitle;

  const HeaderIcon = mode.kind === 'create' ? Plus : isEdit ? Edit2 : Copy;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      if (mode.kind === 'create') {
        const id = await onCreate({ name, description, pinned });
        if (id !== null) onClose();
      } else if (mode.kind === 'edit') {
        const ok = await onUpdate(mode.playlist.id, { name, description, pinned });
        if (ok) onClose();
      } else {
        const id = await onDuplicate(mode.playlist, name);
        if (id !== null) onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell onClose={onClose} size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={heading}
        icon={<HeaderIcon size={18} />}
        tone="pink"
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
              {isEdit && sourcePlaylist && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" onClick={() => void onPickCover(sourcePlaylist.id)}>
                    <Image size={14} className="text-accent-pink" /> {loc.playlists.changeCover}
                  </Button>
                  {sourcePlaylist.custom_cover_url && (
                    <Button size="sm" onClick={() => void onClearCover(sourcePlaylist.id)}>
                      <RotateCcw size={14} className="text-accent-cyan" /> {loc.playlists.resetMosaic}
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

          {!isDuplicate && (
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
                description={loc.playlists.pinToTopHint}
                icon={<Pin size={16} />}
                tone="amber"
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
            {mode.kind === 'create'
              ? loc.playlists.create
              : mode.kind === 'edit'
                ? loc.common.save
                : loc.playlists.duplicate}
          </Button>
        </ModalFooter>
      </form>
    </ModalShell>
  );
};
