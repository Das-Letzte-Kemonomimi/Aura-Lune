import React, { useState } from 'react';
import { Globe, ImageDown, Search } from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { Badge, Button, Card, EmptyState, LoadingBlock, ModalBody, ModalHeader, ModalShell, TextField } from '../../../components/ui';

type LibraryMusicBrainzMatchPanelProps = Pick<LibraryViewProps, 'setSelectedAlbumForMb' | 'loc' | 'mbSearchTitle' | 'setMbSearchTitle' | 'mbSearchArtist' | 'setMbSearchArtist' | 'handleSearchMusicBrainz' | 'isSearchingMb' | 'mbCandidates' | 'handleSelectCandidateAndFetchCover' | 'isFetchingCover'>;

export const LibraryMusicBrainzMatchPanel: React.FC<LibraryMusicBrainzMatchPanelProps> = ({
  handleSearchMusicBrainz,
  handleSelectCandidateAndFetchCover,
  isFetchingCover,
  isSearchingMb,
  loc,
  mbCandidates,
  mbSearchArtist,
  mbSearchTitle,
  setMbSearchArtist,
  setMbSearchTitle,
  setSelectedAlbumForMb,
}) => {
  const [applyingMbid, setApplyingMbid] = useState<string | null>(null);
  const close = () => setSelectedAlbumForMb(null);
  return (
    <ModalShell onClose={close} size="lg" labelledBy="mb-match-title">
      <ModalHeader
        titleId="mb-match-title"
        title={loc.covers.mbTitle}
        subtitle={loc.covers.mbSubtitle}
        icon={<Globe />}
        onClose={close}
        closeLabel={loc.common.close}
      />

      <div className="grid shrink-0 grid-cols-1 gap-2.5 border-b border-line px-6 py-4 sm:grid-cols-[1fr_1fr_auto]">
        <TextField
          aria-label={loc.covers.searchAlbumPlaceholder}
          value={mbSearchTitle}
          onChange={(e) => setMbSearchTitle(e.target.value)}
          placeholder={loc.covers.searchAlbumPlaceholder}
        />
        <TextField
          aria-label={loc.covers.searchArtistPlaceholder}
          value={mbSearchArtist}
          onChange={(e) => setMbSearchArtist(e.target.value)}
          placeholder={loc.covers.searchArtistPlaceholder}
        />
        <Button
          variant="primary"
          busy={isSearchingMb}
          onClick={() => void handleSearchMusicBrainz()}
        >
          <Search /> {loc.covers.searchBtn}
        </Button>
      </div>

      <ModalBody>
        {isSearchingMb ? (
          <LoadingBlock label={loc.covers.mbSearching} />
        ) : (
          !mbCandidates?.length && (
            <EmptyState icon={<Globe />} title={mbCandidates ? loc.notifications.mbNoMatches : loc.covers.mbSearchHint} />
          )
        )}

        {!isSearchingMb && mbCandidates?.map((cand) => (
          <Card key={cand.mbid} padding="none" className="flex items-center justify-between gap-3 p-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-fg">{cand.title}</h3>
                <Badge tone={cand.score >= 90 ? 'green' : 'amber'}>
                  {cand.score}% {loc.covers.mbMatchScore}
                </Badge>
              </div>
              <p className="mt-0.5 text-ui text-fg-secondary">
                {[cand.artist, cand.date, cand.country, cand.track_count && `${cand.track_count} ${loc.library.tracks}`].filter(Boolean).join(' · ')}
              </p>
              <p className="font-mono text-xxs text-fg-muted">MBID: {cand.mbid}</p>
            </div>

            <Button
              busy={isFetchingCover && applyingMbid === cand.mbid}
              disabled={isFetchingCover && applyingMbid !== cand.mbid}
              onClick={() => {
                setApplyingMbid(cand.mbid);
                void handleSelectCandidateAndFetchCover(cand);
              }}
            >
              <ImageDown /> {loc.covers.applyCover}
            </Button>
          </Card>
        ))}
      </ModalBody>
    </ModalShell>
  );
};
