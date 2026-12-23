//! Picking one cover without asking the listener.

use super::*;

impl CoverArtArchiveClient {
    /// Returns the best cover only when it really is the wanted album
    /// (`match_score >= AUTO_ACCEPT_SCORE`).
    pub async fn find_best_cover(
        &self,
        album: &str,
        artist: &str,
        title_hint: Option<&str>,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        self.find_best_cover_for_album(
            album,
            artist,
            title_hint,
            &AlbumLookupContext::default(),
            mb,
        )
        .await
    }

    /// Context-aware best cover lookup (`match_score >= AUTO_ACCEPT_SCORE`) for single-album auto-fetch
    /// and Discord Rich Presence.
    pub async fn find_best_cover_for_album(
        &self,
        album: &str,
        artist: &str,
        title_hint: Option<&str>,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        if !cover_query::is_unknown_album(album) {
            let candidates = self
                .search_cover_candidates_for_album(album, artist, ctx, mb)
                .await;
            if let Some(best) = candidates
                .into_iter()
                .find(|c| c.match_score >= AUTO_ACCEPT_SCORE)
            {
                return Some(best);
            }
        }
        let title = title_hint?.trim();
        if title.is_empty() || cover_query::is_neutral_artist(&clean_artist_name(artist)) {
            return None;
        }
        self.find_cover_by_song(artist, title).await
    }

    /// Closest release for Discord Rich Presence when no candidate reaches `AUTO_ACCEPT_SCORE`
    /// (e.g. an edition album whose parent release exists online under another artist credit and
    /// track count). Re-ranks the cached [`Self::search_cover_candidates_for_album`] results with
    /// [`cover_query::closest_match_score`]; ties prefer the closest release year.
    pub async fn find_closest_cover_for_album(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        let candidates = self
            .search_cover_candidates_for_album(album, artist, ctx, mb)
            .await;
        candidates
            .into_iter()
            .filter_map(|c| {
                let score = cover_query::closest_match_score(album, artist, &c.title, &c.artist);
                (score >= CLOSEST_ACCEPT_SCORE).then_some((score, c))
            })
            .min_by_key(|(score, c)| {
                let year_gap = match (ctx.year, c.release_year) {
                    (Some(a), Some(b)) => (a - b).abs(),
                    _ => i64::MAX,
                };
                (std::cmp::Reverse(*score), year_gap)
            })
            .map(|(_, c)| c)
    }

    /// Stricter lookup for unattended background cover fetching (`BACKGROUND_AUTO_ACCEPT_SCORE = 90`).
    /// Prevents homonym/short-name mistakes by refusing neutral artists (without a verified MBID),
    /// rejecting close-tie different covers, and verifying against album track titles when ambiguous.
    pub async fn find_high_confidence_cover(
        &self,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
        mb: Option<&MusicBrainzClient>,
    ) -> Option<CoverCandidateDto> {
        if cover_query::is_unknown_album(album) {
            return None;
        }
        let has_mbid = ctx
            .release_mbid
            .as_deref()
            .is_some_and(|m| !m.trim().is_empty());
        if cover_query::is_neutral_artist(&clean_artist_name(artist)) && !has_mbid {
            return None;
        }

        let candidates = self
            .search_cover_candidates_for_album(album, artist, ctx, mb)
            .await;
        let top = candidates.first()?;
        if top.match_score < BACKGROUND_AUTO_ACCEPT_SCORE {
            return None;
        }

        let has_close_conflict = candidates.iter().skip(1).any(|other| {
            other.full_url != top.full_url
                && top.match_score.saturating_sub(other.match_score) <= 6
                && cover_query::normalize(&other.title) != cover_query::normalize(&top.title)
        });
        let needs_track_verification = cover_query::is_ambiguity_prone(album, artist)
            || has_close_conflict
            || top.match_score < 95;

        if needs_track_verification && !ctx.sample_tracks.is_empty() {
            let track_verified = self
                .verify_candidate_tracks(top, &ctx.sample_tracks, mb)
                .await;
            match track_verified {
                Some(true) => return Some(top.clone()),
                Some(false) => return None,
                None if has_close_conflict || cover_query::is_ambiguity_prone(album, artist) => {
                    return None;
                }
                None => {}
            }
        } else if has_close_conflict {
            return None;
        }

        Some(top.clone())
    }
}
