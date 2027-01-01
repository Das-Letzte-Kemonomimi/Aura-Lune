import React, { useRef, useState } from 'react';
import { invoke } from '../api/ipc';
import type { AlbumRecord, AlbumWithStatsRecord, ReleaseCandidateDto, TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/player';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

export interface UseMusicBrainzManagerOptions extends Messenger {
  setAlbums: React.Dispatch<React.SetStateAction<AlbumWithStatsRecord[]>>;
  loadLibrary: () => Promise<void>;
  status: PlaybackStatus;
  currentAlbum: AlbumRecord | null;
  currentPlayingTrack: TrackRecord | null;
  setTrackDirectCover: (cover: string) => void;
}

/** Covers chosen by hand: a MusicBrainz release for an album, or an image file. */
export function useMusicBrainzManager({
  setAlbums,
  loadLibrary,
  showMessage,
  loc,
  status,
  currentAlbum,
  currentPlayingTrack,
  setTrackDirectCover,
}: UseMusicBrainzManagerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [selectedAlbumForMb, setSelectedAlbumForMb] = useState<AlbumRecord | null>(null);
  const [mbSearchTitle, setMbSearchTitle] = useState('');
  const [mbSearchArtist, setMbSearchArtist] = useState('');
  /** What the last search found; `null` until one succeeded for this album. */
  const [mbCandidates, setMbCandidates] = useState<ReleaseCandidateDto[] | null>(null);
  const [isSearchingMb, setIsSearchingMb] = useState(false);
  const [isFetchingCover, setIsFetchingCover] = useState(false);
  /** Moves on with every search and every opened album, whose dialog the older answers are not for. */
  const searchRef = useRef(0);

  const handleOpenMbModal = useStableCallback((album: AlbumRecord) => {
    searchRef.current += 1;
    setIsSearchingMb(false);
    setSelectedAlbumForMb(album);
    setMbSearchTitle(album.title);
    setMbSearchArtist(album.album_artist);
    setMbCandidates(null);
  });

  const handleSearchMusicBrainz = useStableCallback(async () => {
    const album = mbSearchTitle.trim();
    if (!album) {
      showMessage(loc.notifications.mbSearchPrompt, true);
      return;
    }
    const search = ++searchRef.current;
    setIsSearchingMb(true);
    await attempt(async () => {
      const artist = mbSearchArtist.trim();
      const candidates = await invoke<ReleaseCandidateDto[]>('search_musicbrainz_releases', { album, artist });
      if (searchRef.current !== search) return;
      setMbCandidates(candidates);
      if (candidates.length === 0) showMessage(loc.notifications.mbNoMatches, true);
      else showMessage(fmt(loc.notifications.mbFoundReleases, String(candidates.length)));
    });
    if (searchRef.current === search) setIsSearchingMb(false);
  });

  /** Puts a saved cover on its album in the list. */
  const showCover = (albumId: number, cover: Partial<AlbumRecord>) =>
    setAlbums((prev) => prev.map((album) => (album.id === albumId ? { ...album, ...cover } : album)));

  const handleSelectCandidateAndFetchCover = useStableCallback(async ({ mbid }: ReleaseCandidateDto) => {
    const album = selectedAlbumForMb;
    if (!album) return;
    setIsFetchingCover(true);
    await attempt(async () => {
      const cover = await invoke<string>('fetch_and_apply_cover', { albumId: album.id, mbid });
      showCover(album.id, { cover_path: cover, release_mbid: mbid });
      showMessage(fmt(loc.notifications.caaCoverDownloaded, album.title));
      // The dialog may be open for another album by now.
      setSelectedAlbumForMb((open) => (open === album ? null : open));
      if (album.id <= 0) await loadLibrary();
    });
    setIsFetchingCover(false);
  });

  const playingUri = useStableCallback(() => status.current_track?.uri);

  /** Asks for an image file and makes it the cover of `album`, or of what plays. */
  const handleUploadCustomCoverDirect = useStableCallback(async (chosen?: AlbumRecord | null) => {
    await attempt(async () => {
      const uri = playingUri();
      const playing = status.current_track;
      const album = chosen ?? currentAlbum;
      const filePath = await invoke<string | null>('pick_image_file');
      if (!filePath) return;
      const albumId = album?.id ?? 0;
      const albumTitle = album?.title || playing?.album || playing?.title || 'Unknown Album';
      const cover = await invoke<string>('apply_custom_cover_file', {
        albumId,
        filePath,
        albumTitle,
        artist: album?.album_artist || playing?.artist || 'Unknown Artist',
        trackId: currentPlayingTrack?.id ?? null,
      });
      if (albumId > 0) showCover(albumId, { cover_path: cover });
      // The next song may have started while the file was being chosen.
      if (playingUri() === uri) setTrackDirectCover(cover);
      showMessage(fmt(loc.covers.customCoverSaved, albumTitle));
      await loadLibrary();
    });
  });

  return {
    selectedAlbumForMb,
    setSelectedAlbumForMb,
    mbSearchTitle,
    setMbSearchTitle,
    mbSearchArtist,
    setMbSearchArtist,
    mbCandidates,
    isSearchingMb,
    isFetchingCover,
    handleOpenMbModal,
    handleSearchMusicBrainz,
    handleSelectCandidateAndFetchCover,
    handleUploadCustomCoverDirect,
  };
}
