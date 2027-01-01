import React, { useCallback, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, ConfirmDialog, ModalBody, ModalFooter, ModalHeader, ModalShell, TextField } from '../../../components/ui';
import { Edit2, Trash2 } from '../../../components/ui/icons';
import { useServerPlaylist } from '../../../hooks/useServerSync';
import type { Translations } from '../../../i18n';
import type { CollectionDetail } from '../../../types/integrations';
import { fmt } from '../../../utils/fmt';

interface ServerPlaylistActionsProps {
  loc: Translations;
  playlist: CollectionDetail;
  onRenamed: () => void;
  onDeleted: () => void;
  showMessage: (msg: string, isError?: boolean) => void;
}

/** Rename and delete for a playlist that lives on the user's own server. */
export const ServerPlaylistActions: React.FC<ServerPlaylistActionsProps> = ({ loc, playlist, onRenamed, onDeleted, showMessage }) => {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [confirming, setConfirming] = useState(false);
  const closeRename = useCallback(() => setRenaming(false), []);
  const titleId = useId();
  const formId = useId();
  const s = loc.serverSync;
  const server = useServerPlaylist(playlist.provider_id, playlist.id, showMessage);

  const rename = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const next = name.trim();
    if (!next || !(await server.rename(next))) return;
    setRenaming(false);
    onRenamed();
  };

  const remove = async () => {
    if (!(await server.remove())) return;
    setConfirming(false);
    onDeleted();
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setName(playlist.title);
          setRenaming(true);
        }}
      >
        <Edit2 />
        {s.rename}
      </Button>
      <Button variant="danger" onClick={() => setConfirming(true)}>
        <Trash2 />
        {s.deletePlaylist}
      </Button>
      {/* Outside the page header, whose layout containment would trap a dialog inside it. */}
      {createPortal(
        <>
          {renaming && (
            <ModalShell onClose={closeRename} size="sm" labelledBy={titleId}>
              <ModalHeader titleId={titleId} icon={<Edit2 />} title={s.rename} onClose={closeRename} closeLabel={loc.common.close} />
              <ModalBody>
                <form id={formId} onSubmit={rename}>
                  <TextField aria-label={s.rename} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
                </form>
              </ModalBody>
              <ModalFooter>
                <Button onClick={closeRename}>{loc.common.cancel}</Button>
                <Button type="submit" form={formId} variant="primary" disabled={!name.trim()} busy={server.busy}>
                  {s.rename}
                </Button>
              </ModalFooter>
            </ModalShell>
          )}
          <ConfirmDialog
            open={confirming}
            onClose={() => setConfirming(false)}
            onConfirm={() => void remove()}
            title={s.deletePlaylist}
            message={fmt(s.deleteConfirm, playlist.title)}
            confirmLabel={s.deletePlaylist}
            cancelLabel={loc.common.cancel}
            icon={<Trash2 />}
            busy={server.busy}
          />
        </>,
        document.body,
      )}
    </>
  );
};
