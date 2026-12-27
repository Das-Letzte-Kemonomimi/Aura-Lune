import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { Search, Image as ImageIcon, Check, Sparkles, Upload, FolderOpen } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Badge, Button, Callout, Card, EmptyState, ModalHeader, ModalShell, SectionHeader, Spinner, TextField } from '../ui';

import type { CoverCandidate } from '../../types/library';
import {
  isBestCoverCandidate,
  isLowScoreCoverCandidate,
  sortCoverCandidates,
} from './coverCandidateModel';

export type { CoverCandidate };

interface CoverArtPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  albumId: number;
  initialAlbum: string;
  initialArtist: string;
  trackId?: number | null;
  onCoverApplied: (coverDataUri: string) => void;
  currentLang?: Language;
}

// Module-level RAM cache: instant results (0 ms) for albums opened before
const localCoverCache = new Map<string, CoverCandidate[]>();
const MAX_CACHED_SEARCHES = 50;

function rememberSearch(key: string, results: CoverCandidate[]): void {
  localCoverCache.delete(key);
  localCoverCache.set(key, results);
  if (localCoverCache.size <= MAX_CACHED_SEARCHES) return;
  const oldest = localCoverCache.keys().next().value;
  if (oldest !== undefined) localCoverCache.delete(oldest);
}

export const CoverArtPickerModal: React.FC<CoverArtPickerModalProps> = ({
  isOpen,
  onClose,
  albumId,
  initialAlbum,
  initialArtist,
  trackId,
  onCoverApplied,
  currentLang = 'en',
}) => {
  const titleId = useId();
  const [albumQuery, setAlbumQuery] = useState(initialAlbum);
  const [artistQuery, setArtistQuery] = useState(initialArtist);
  const [candidates, setCandidates] = useState<CoverCandidate[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isApplying, setIsApplying] = useState<string | null>(null);
  const [isUploadingCustom, setIsUploadingCustom] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Only the latest search writes its results: an older one may answer after it.
  const latestSearch = useRef(0);

  const t = getTranslations(currentLang);

  const performSearch = useCallback(async (album: string, artist: string) => {
    if (!album.trim() && !artist.trim()) return;
    const cacheKey = `${albumId}:${album.trim().toLowerCase()}---${artist.trim().toLowerCase()}`;
    const request = ++latestSearch.current;
    const cached = localCoverCache.get(cacheKey);
    if (cached && cached.length > 0) {
      setCandidates(cached);
      setIsSearching(false);
      setErrorMsg(null);
      return;
    }

    setIsSearching(true);
    setErrorMsg(null);
    try {
      const results = sortCoverCandidates(
        await invoke<CoverCandidate[]>('search_cover_candidates', {
          album: album.trim(),
          artist: artist.trim(),
          albumId: albumId > 0 ? albumId : null,
        }),
      );
      rememberSearch(cacheKey, results);
      if (request !== latestSearch.current) return;
      setCandidates(results);
      if (results.length === 0) {
        setErrorMsg(t.covers.noCoversFound);
      }
    } catch (err: unknown) {
      if (request !== latestSearch.current) return;
      setErrorMsg(`${t.covers.searchError}: ${errorMessage(err)}`);
    } finally {
      if (request === latestSearch.current) setIsSearching(false);
    }
  }, [albumId, t.covers.noCoversFound, t.covers.searchError]);

  useEffect(() => {
    if (!isOpen) return;
    setAlbumQuery(initialAlbum);
    setArtistQuery(initialArtist);
    void performSearch(initialAlbum, initialArtist);
    // A search of a closed dialog, or of the previous album, is no longer wanted.
    return () => {
      latestSearch.current += 1;
    };
  }, [isOpen, initialAlbum, initialArtist, performSearch]);

  const handleApply = async (candidate: CoverCandidate) => {
    setIsApplying(candidate.full_url);
    setErrorMsg(null);
    try {
      const coverDataUri = await invoke<string>('apply_cover_url', {
        albumId,
        coverUrl: candidate.full_url,
        albumTitle: initialAlbum || albumQuery,
        artist: initialArtist || artistQuery,
        trackId: trackId ?? null,
      });
      onCoverApplied(coverDataUri);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(`${t.covers.applyError}: ${errorMessage(err)}`);
    } finally {
      setIsApplying(null);
    }
  };

  const handlePickLocalCover = async () => {
    setIsUploadingCustom(true);
    setErrorMsg(null);
    try {
      const selectedPath = await invoke<string | null>('pick_image_file');
      if (selectedPath) {
        const coverDataUri = await invoke<string>('apply_custom_cover_file', {
          albumId,
          filePath: selectedPath,
          albumTitle: initialAlbum,
          artist: initialArtist,
          trackId: trackId ?? null,
        });
        onCoverApplied(coverDataUri);
        onClose();
      }
    } catch (err: unknown) {
      setErrorMsg(`${t.covers.uploadError}: ${errorMessage(err)}`);
    } finally {
      setIsUploadingCustom(false);
    }
  };

  const handleCustomFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const processImageFile = (file: File) => {
    setIsUploadingCustom(true);
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = reader.result as string;
        const ext = file.name.split('.').pop() || 'jpg';
        const coverDataUri = await invoke<string>('apply_custom_cover_data', {
          albumId,
          dataBase64: dataUrl,
          extension: ext,
          albumTitle: initialAlbum,
          artist: initialArtist,
          trackId: trackId ?? null,
        });
        onCoverApplied(coverDataUri);
        onClose();
      } catch (err: unknown) {
        setErrorMsg(`${t.covers.uploadError}: ${errorMessage(err)}`);
      } finally {
        setIsUploadingCustom(false);
      }
    };
    reader.onerror = () => {
      setErrorMsg(t.covers.uploadError);
      setIsUploadingCustom(false);
    };
    reader.readAsDataURL(file);
  };

  if (!isOpen) return null;

  return (
    <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.covers.title}
        subtitle={t.covers.subtitle}
        icon={<Sparkles size={20} />}
        onClose={onClose}
        closeLabel={t.common.close}
      />

      {/* Custom cover from disk, or dropped onto this strip */}
      <div
        className={cn(
          'flex shrink-0 items-center justify-between gap-4 border-b border-line px-6 py-4 transition-colors duration-200',
          isDraggingOver ? 'bg-accent-pink/20 outline-2 outline-accent-pink outline-dashed' : 'bg-white/3',
        )}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingOver(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDraggingOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file && file.type.startsWith('image/')) {
            processImageFile(file);
          }
        }}
      >
        <input
          type="file"
          ref={fileInputRef}
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={handleCustomFileInputChange}
        />
        <SectionHeader
          as="h3"
          icon={<Upload size={20} />}
          title={t.covers.uploadCustomCover}
          description={t.covers.dragDropCoverHint}
          className="flex-1"
        />
        <div className="flex shrink-0 gap-2.5">
          <Button onClick={() => fileInputRef.current?.click()} disabled={isUploadingCustom}>
            <FolderOpen />
            {t.settings.chooseFile}
          </Button>
          <Button variant="primary" onClick={handlePickLocalCover} disabled={isUploadingCustom}>
            {isUploadingCustom ? <Spinner size="sm" /> : <Upload />}
            {isUploadingCustom ? t.covers.downloading : t.covers.uploadFromDisk}
          </Button>
        </div>
      </div>

      {/* Search (Enter in either field searches) */}
      <form
        className="flex shrink-0 gap-3 border-b border-line bg-black/25 px-6 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          void performSearch(albumQuery, artistQuery);
        }}
      >
        <TextField
          aria-label={t.covers.searchAlbumPlaceholder}
          value={albumQuery}
          onChange={(e) => setAlbumQuery(e.target.value)}
          placeholder={t.covers.searchAlbumPlaceholder}
          className="flex-1"
        />
        <TextField
          aria-label={t.covers.searchArtistPlaceholder}
          value={artistQuery}
          onChange={(e) => setArtistQuery(e.target.value)}
          placeholder={t.covers.searchArtistPlaceholder}
          className="flex-1"
        />
        <Button type="submit" variant="secondary" disabled={isSearching}>
          {isSearching ? <Spinner size="sm" /> : <Search />}
          {t.covers.searchBtn}
        </Button>
      </form>

      {/* Outside the scrolling list, so it is seen from any place in it. Without results the empty state says it. */}
      {errorMsg && (isSearching || candidates.length > 0) && (
        <Callout tone="danger" className="mx-6 mt-4 shrink-0">
          {errorMsg}
        </Callout>
      )}

      <div className="min-h-80 flex-1 overflow-y-auto p-6">
        {isSearching && (
          <div className="flex h-60 flex-col items-center justify-center gap-3 text-fg-secondary">
            <Spinner size="lg" />
            <span>{t.covers.searching}</span>
          </div>
        )}

        {!isSearching && errorMsg && candidates.length === 0 && (
          <EmptyState
            icon={<ImageIcon size={44} />}
            title={errorMsg}
            description={t.covers.hintNoCovers}
            className="h-60"
          />
        )}

        {!isSearching && candidates.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(50),1fr))] gap-4.5">
            {candidates.map((cand, idx) => {
              const isSelected = isApplying === cand.full_url;
              const isBestMatch = isBestCoverCandidate(cand, idx);
              const isLowScore = isLowScoreCoverCandidate(cand);
              return (
                <Card
                  key={cand.full_url || idx}
                  variant="inset"
                  padding="none"
                  highlight={isSelected ? 'pink' : isBestMatch ? 'green' : false}
                  className={cn(
                    'relative flex flex-col overflow-hidden rounded-2xl shadow-panel transition-opacity',
                    isLowScore && !isSelected && 'opacity-65 hover:opacity-100',
                  )}
                >
                  <div className="relative aspect-square w-full overflow-hidden bg-deep">
                    <img
                      src={cand.thumbnail_url}
                      alt={cand.title}
                      loading="lazy"
                      className="absolute inset-0 size-full object-cover"
                    />
                    {isBestMatch && (
                      <Badge tone="green" size="xs" className="absolute top-2 left-2 bg-black/75">
                        {t.covers.bestMatch}
                      </Badge>
                    )}
                    <Badge tone="cyan" size="xs" className="absolute top-2 right-2 bg-black/75">
                      {cand.width ? `${cand.width}×${cand.height}` : 'HD'}
                    </Badge>
                  </div>

                  <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                    <div>
                      <h4 className="truncate text-sm font-bold text-fg" title={cand.title}>
                        {cand.title}
                      </h4>
                      <p className="mt-1 truncate text-xs text-fg-secondary" title={cand.artist}>
                        {cand.artist}
                      </p>
                      <span className="mt-1.5 inline-block text-xxs font-semibold text-fg-muted">{cand.source}</span>
                    </div>

                    <Button size="sm" onClick={() => handleApply(cand)} disabled={isApplying !== null} className="w-full">
                      {isSelected ? <Spinner size="sm" /> : <Check />}
                      {isSelected ? t.covers.downloading : t.covers.applyCover}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
};
