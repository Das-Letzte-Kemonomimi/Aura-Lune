import React, { useCallback, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, MenuDivider, ModalBody, ModalHeader, ModalShell, Spinner, TextField } from '../../../components/ui';
import { Check, Download, Heart, ListPlus, MoreVertical, Trash2 } from '../../../components/ui/icons';
import { invoke } from '../../../api/ipc';
import { useServerTrack } from '../../../hooks/useServerSync';
import type { Translations } from '../../../i18n';
import type { CatalogItem } from '../../../types/integrations';
import { fmt } from '../../../utils/fmt';
import { StarRating, TrackAction } from '../../library/sections/trackRowParts';

/** The server playlist a track row belongs to, when the list is one. */
export interface OpenServerPlaylist {
  id: string;
  /** Reloads the page after the playlist changed. */
  onChanged: () => void;
}

interface ServerTrackMenuProps {
  loc: Translations;
  track: CatalogItem;
  /** Zero-based position in the list. */
  index: number;
  playlist?: OpenServerPlaylist;
}

const menuButton = 'w-full justify-start';

/** Favorite, rating and playlist actions that are saved on the user's own server. */
export const ServerTrackMenu: React.FC<ServerTrackMenuProps> = ({ loc, track, index, playlist }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const titleId = useId();
  const label = `${loc.serverSync.menuLabel}: ${track.title}`;

  return (
    <>
      <TrackAction label={label} tone="neutral" onClick={() => setOpen(true)}>
        <MoreVertical />
      </TrackAction>
      {open &&
        // A track row skips painting off screen, which would clip anything opened inside it.
        createPortal(
          <ModalShell onClose={close} size="sm" labelledBy={titleId}>
            <ModalHeader titleId={titleId} title={track.title} subtitle={loc.serverSync.menuLabel} onClose={close} closeLabel={loc.common.close} />
            <ModalBody>
              <ServerTrackPanel loc={loc} track={track} index={index} playlist={playlist} onClose={close} />
            </ModalBody>
          </ModalShell>,
          document.body,
        )}
    </>
  );
};

/** Mounted only while the menu is open, so it loads fresh state every time. */
function ServerTrackPanel({ loc, track, index, playlist, onClose }: ServerTrackMenuProps & { onClose: () => void }) {
  const server = useServerTrack(track.provider_id, track.id);
  const [newName, setNewName] = useState('');
  const [addedTo, setAddedTo] = useState<string | null>(null);
  const { load } = server;
  const s = loc.serverSync;

  React.useEffect(() => {
    void load();
  }, [load]);

  const add = async (id: string, name: string) => {
    setAddedTo(null);
    if (await server.addToPlaylist(id)) setAddedTo(name);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setAddedTo(null);
    if (await server.createPlaylist(name)) {
      setAddedTo(name);
      setNewName('');
      void load();
    }
  };

  const remove = async () => {
    if (!playlist) return;
    if (await server.removeFromPlaylist(playlist.id, index)) {
      onClose();
      playlist.onChanged();
    }
  };

  const { state } = server;

  return (
    <div className="flex flex-col gap-1">
      {!state && server.busy && <Spinner className="m-2 self-center" />}

      {state && (
        <>
          <Button
            variant="ghost"
            size="sm"
            className={menuButton}
            aria-pressed={state.favorite}
            disabled={server.busy}
            onClick={() => void server.setFavorite(!state.favorite)}
          >
            <Heart fill={state.favorite ? 'currentColor' : 'none'} className="text-accent-pink" />
            {state.favorite ? s.unfavorite : s.favorite}
          </Button>
          {state.rating !== null && (
            <div className="flex items-center justify-between px-3 py-1 text-xs text-fg-secondary">
              <span>{loc.library.rating}</span>
              <StarRating loc={loc} rating={state.rating} onRate={(stars) => void server.setRating(stars)} />
            </div>
          )}
          <MenuDivider />
          <div className="label-caps px-3 py-1">{s.addToPlaylist}</div>
          <div className="flex max-h-48 flex-col overflow-y-auto">
            {server.playlists.map((p) => (
              <Button key={p.id} variant="ghost" size="sm" className={menuButton} disabled={server.busy} onClick={() => void add(p.id, p.name)}>
                <ListPlus />
                <span className="truncate">{p.name}</span>
              </Button>
            ))}
          </div>
          <form onSubmit={(e) => void create(e)} className="flex items-center gap-1 px-1">
            <TextField size="sm" aria-label={s.newPlaylist} placeholder={s.newPlaylist} value={newName} onChange={(e) => setNewName(e.target.value)} />
            <Button type="submit" size="sm" disabled={server.busy || !newName.trim()}>
              {s.create}
            </Button>
          </form>
        </>
      )}

      {playlist && (
        <>
          <MenuDivider />
          <Button variant="ghost" size="sm" className={menuButton} disabled={server.busy} onClick={() => void remove()}>
            <Trash2 className="text-accent-red" />
            {s.removeFromPlaylist}
          </Button>
        </>
      )}

      {track.provider_id === 'youtube' && (
        <>
          <MenuDivider />
          <Button
            variant="ghost"
            size="sm"
            className={menuButton}
            onClick={() => {
              void invoke('ytdlp_enqueue_provider_items', {
                request: {
                  provider_id: 'youtube',
                  kind: 'track',
                  external_id: track.id,
                  title: track.title,
                },
              }).catch(() => undefined);
              onClose();
            }}
          >
            <Download className="text-accent-purple" />
            {loc.downloads.downloadTrack}
          </Button>
        </>
      )}

      {addedTo && (
        <div role="status" className="flex items-center gap-1.5 px-3 py-1 text-xs text-accent-green">
          <Check size={14} />
          <span className="truncate">{fmt(s.added, addedTo)}</span>
        </div>
      )}
      {server.error && (
        <div role="alert" className="px-3 py-1 text-xs text-accent-red">
          {server.error}
        </div>
      )}
    </div>
  );
}
