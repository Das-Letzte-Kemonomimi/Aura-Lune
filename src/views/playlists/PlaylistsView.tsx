import React, { Suspense, useMemo, useState } from 'react';
import { ListMusic, Plus, Sparkles, Trash2, Upload } from '../../components/ui/icons';
import type { Translations } from '../../i18n';
import type { AlbumRecord, TrackRecord } from '../../types/library';
import type { Playlist } from '../../types/playlist';
import type { CreatePlaylistInput, UpdatePlaylistDetailsInput } from '../../hooks/usePlaylistManager';
import type { SmartPlaylistsApi } from '../../hooks/useSmartPlaylists';
import { requestDescribePlaylist } from '../../state/describePlaylist';
import { fmt } from '../../utils/fmt';
import type { PlaylistOrigin, PlaylistRef } from '../../utils/playlistOrigins';
import { Button, Card, ConfirmDialog, EmptyState, ViewPage } from '../../components/ui';
import { PlaylistShelf } from './sections/PlaylistShelf';
import { PlaylistDetail } from './sections/PlaylistDetail';
import { PlaylistEditorModal, type PlaylistEditorMode } from './sections/PlaylistEditorModal';

const PlaylistSelectModal = React.lazy(() => import('../../components/modals/PlaylistSelectModal').then((m) => ({ default: m.PlaylistSelectModal })));
const SmartPlaylistEditor = React.lazy(() => import('../library/sections/SmartPlaylistEditor').then((m) => ({ default: m.SmartPlaylistEditor })));

export interface PlaylistsViewProps {
  loc: Translations;
  playlists: Playlist[];
  albums: AlbumRecord[];
  activeTrackId: number | null;
  currentPlayingTrack: TrackRecord | null;
  nowPlayingPlaylist: PlaylistOrigin | null;
  selectedPlaylist: Playlist | null;
  playlistTracks: TrackRecord[];
  isLoadingTracks: boolean;
  onCreatePlaylist: (input?: CreatePlaylistInput) => Promise<number | null>;
  onUpdatePlaylistDetails: (playlistId: number, details: UpdatePlaylistDetailsInput) => Promise<boolean>;
  onTogglePinPlaylist: (playlist: Playlist) => Promise<void>;
  onDuplicatePlaylist: (playlist: Playlist, newName: string) => Promise<number | null>;
  onPickPlaylistCover: (playlistId: number) => Promise<void>;
  onClearPlaylistCover: (playlistId: number) => Promise<void>;
  onImportPlaylistM3u8: () => void;
  onExportPlaylistM3u8: (playlist: Playlist) => void;
  onDeletePlaylist: (id: number, name: string) => Promise<void> | void;
  onOpenPlaylist: (playlist: Playlist) => void;
  onPlayPlaylist: (playlist: Playlist) => void;
  onShufflePlaylist: (playlist: Playlist) => void;
  onAddPlaylistToQueue: (playlist: Playlist) => void;
  onPlayLibraryTrack: (
    track: TrackRecord,
    playlist?: TrackRecord[],
    source?: PlaylistRef,
    startIndex?: number,
  ) => void;
  onShuffleAll: (sourceTracks?: TrackRecord[], source?: PlaylistRef) => void;
  onAddTrackToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddTrackNextToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  onAddUrisToQueue: (uris: string[]) => Promise<void>;
  onToggleFavorite: (trackId: number, e?: React.MouseEvent) => void;
  onSetTrackRating: (trackId: number, stars: number) => void;
  onShowTrackStats: (track: TrackRecord) => void;
  onCreatePlaylistWithTracks: (name: string, trackIds: number[]) => Promise<void>;
  smartPlaylists: SmartPlaylistsApi;
  onAddTracksToPlaylist: (playlistId: number, trackIds: number[]) => Promise<boolean>;
  onRemoveTrackFromPlaylist: (
    playlistId: number,
    entryIndex: number,
    trackId: number,
    e?: React.MouseEvent,
  ) => void;
  onRemoveTracksFromPlaylist: (playlistId: number, entryIndices: number[]) => Promise<void>;
  onMovePlaylistTracks: (playlistId: number, fromIndices: number[], insertSlot: number) => Promise<void>;
  onReplacePlaylistTracks: (
    playlistId: number,
    trackIds: number[],
    toastMessage?: string,
    allowUndo?: boolean,
  ) => Promise<void>;
  onOpenAlbum: (album: AlbumRecord) => void;
  onEditTags: (track: TrackRecord) => void;
  onCreateStemProject: (track: TrackRecord) => void;
  onOpenContainingFolder: (path: string, e: React.MouseEvent) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = (props) => {
  const { loc, playlists, albums, nowPlayingPlaylist, selectedPlaylist, smartPlaylists } = props;
  const [editorMode, setEditorMode] = useState<PlaylistEditorMode | null>(null);
  const [tracksForPlaylist, setTracksForPlaylist] = useState<TrackRecord[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const albumsById = useMemo(() => new Map(albums.map((a) => [a.id, a])), [albums]);

  const editorPlaylist = useMemo(() => {
    if (!editorMode || editorMode.kind === 'create') return editorMode;
    const fresh = playlists.find((p) => p.id === editorMode.playlist.id);
    return fresh ? { ...editorMode, playlist: fresh } : editorMode;
  }, [editorMode, playlists]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    try {
      await props.onDeletePlaylist(deleteTarget.id, deleteTarget.name);
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const closePlaylistPicker = () => setTracksForPlaylist([]);

  return (
    <ViewPage>
      <Card variant="panel" padding="md" className="flex flex-col gap-3 short:py-3">
        <PlaylistShelf
          loc={loc}
          playlists={playlists}
          albumsById={albumsById}
          selectedId={selectedPlaylist?.id ?? null}
          playingId={nowPlayingPlaylist?.playlistId ?? null}
          onOpen={props.onOpenPlaylist}
          onPlay={props.onPlayPlaylist}
          onShuffle={props.onShufflePlaylist}
          onAddToQueue={props.onAddPlaylistToQueue}
          onTogglePin={(pl) => void props.onTogglePinPlaylist(pl)}
          onEdit={(playlist) => setEditorMode({ kind: 'edit', playlist })}
          onDuplicate={(playlist) => setEditorMode({ kind: 'duplicate', playlist })}
          onExportM3u8={props.onExportPlaylistM3u8}
          onRequestDelete={setDeleteTarget}
          onCreate={() => setEditorMode({ kind: 'create' })}
          onCreateSmart={smartPlaylists.openNew}
          onImportM3u8={props.onImportPlaylistM3u8}
        />
        {playlists.length === 0 && (
          <EmptyState
            icon={<ListMusic size={28} />}
            title={loc.playlists.subtitle}
            description={loc.playlists.emptyLibraryHint}
            action={
              <>
                <Button variant="primary" onClick={() => setEditorMode({ kind: 'create' })}>
                  <Plus /> {loc.playlists.newPlaylist}
                </Button>
                <Button onClick={requestDescribePlaylist}>
                  <Sparkles /> {loc.playlists.describeWithAi}
                </Button>
                <Button onClick={props.onImportPlaylistM3u8}>
                  <Upload /> {loc.playlists.importM3u8}
                </Button>
              </>
            }
          />
        )}
        {playlists.length > 0 && !selectedPlaylist && <p className="text-ui text-fg-secondary">{loc.playlists.pickOne}</p>}
      </Card>

      {selectedPlaylist && (
        // A new key for each playlist: its search, order and selection start afresh.
        <PlaylistDetail
          {...props}
          key={selectedPlaylist.id}
          playlist={selectedPlaylist}
          albumsById={albumsById}
          onEdit={setEditorMode}
          onPickPlaylistFor={setTracksForPlaylist}
          onRequestDelete={setDeleteTarget}
        />
      )}

      {tracksForPlaylist.length > 0 && (
        <Suspense fallback={null}>
          <PlaylistSelectModal
            onClose={closePlaylistPicker}
            trackIds={tracksForPlaylist.map((track) => track.id)}
            title={tracksForPlaylist.length === 1 ? tracksForPlaylist[0].title : undefined}
            playlists={playlists}
            albums={albums}
            onSelectPlaylist={(playlistId, trackIds) => {
              closePlaylistPicker();
              void props.onAddTracksToPlaylist(playlistId, trackIds);
            }}
            onCreateAndAdd={async (name, trackIds) => {
              await props.onCreatePlaylistWithTracks(name, trackIds);
              closePlaylistPicker();
            }}
            loc={loc}
          />
        </Suspense>
      )}

      {smartPlaylists.draft && (
        <Suspense fallback={null}>
          <SmartPlaylistEditor loc={loc} api={smartPlaylists} draft={smartPlaylists.draft} />
        </Suspense>
      )}

      <PlaylistEditorModal
        mode={editorPlaylist}
        albumsById={albumsById}
        loc={loc}
        onClose={() => setEditorMode(null)}
        onCreate={props.onCreatePlaylist}
        onUpdate={props.onUpdatePlaylistDetails}
        onDuplicate={props.onDuplicatePlaylist}
        onPickCover={props.onPickPlaylistCover}
        onClearCover={props.onClearPlaylistCover}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => !deleteBusy && setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
        title={loc.playlists.deleteConfirmTitle}
        message={deleteTarget ? fmt(loc.playlists.deleteConfirmMessage, deleteTarget.name) : ''}
        confirmLabel={loc.playlists.delete}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 size={18} />}
        busy={deleteBusy}
      />
    </ViewPage>
  );
};
