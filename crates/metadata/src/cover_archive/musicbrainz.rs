//! Covers of MusicBrainz releases from the Cover Art Archive.

use super::*;

/// A release whose pictures are not known yet.
fn release_candidate(release: ReleaseCandidateDto) -> CoverCandidateDto {
    CoverCandidateDto {
        source: "Cover Art Archive".to_string(),
        title: release.title,
        artist: release.artist,
        thumbnail_url: String::new(),
        full_url: String::new(),
        width: None,
        height: None,
        match_score: 0,
        release_year: year_of(release.date.as_deref()),
        release_mbid: Some(release.mbid),
        track_count: release.track_count,
        tracklist_url: None,
    }
}

impl CoverArtArchiveClient {
    /// Looks releases up on MusicBrainz and checks the Cover Art Archive concurrently for all
    /// qualifying releases. Used for anime/game soundtracks, niche releases, and homonym disambiguation.
    pub(super) async fn query_musicbrainz_covers(
        &self,
        mb: &MusicBrainzClient,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
    ) -> Vec<CoverCandidateDto> {
        let Ok(releases) = mb.search_releases(album, artist, &ctx.sample_tracks).await else {
            return Vec::new();
        };

        let mut seen = HashSet::new();
        let selected = releases
            .into_iter()
            .map(release_candidate)
            .filter(|release| release.score(album, artist, ctx) >= MIN_MB_RELEASE_SCORE)
            .filter(|release| {
                seen.insert((
                    cover_query::normalize(&release.title),
                    cover_query::normalize(&release.artist),
                    release.track_count,
                ))
            })
            .take(MAX_MB_RELEASES);

        let mut join_set = JoinSet::new();
        for release in selected {
            let this = self.clone();
            join_set.spawn(async move { this.with_front_cover(release).await });
        }

        // `join_all` would pass on the panic of one lookup and lose the covers of the others.
        let mut covers = Vec::new();
        while let Some(found) = join_set.join_next().await {
            covers.extend(found.ok().flatten());
        }
        covers
    }

    /// Fills in the pictures from the Cover Art Archive index. `None` when it has no images.
    async fn with_front_cover(&self, release: CoverCandidateDto) -> Option<CoverCandidateDto> {
        let mbid = release.release_mbid.as_deref()?;
        ensure_safe_token(mbid).ok()?;
        let url = format!("https://coverartarchive.org/release/{mbid}");
        let json = self.get_json(&url).await?;
        let images = json["images"].as_array()?;
        let image = images
            .iter()
            .find(|i| i["front"] == true)
            .or_else(|| images.first())?;
        let https = |url: &str| url.replacen("http://", "https://", 1);
        let full_url = https(image["image"].as_str()?);
        let thumbnails = &image["thumbnails"];
        let thumbnail = thumbnails["500"]
            .as_str()
            .or_else(|| thumbnails["large"].as_str());
        Some(CoverCandidateDto {
            thumbnail_url: thumbnail.map_or_else(|| full_url.clone(), https),
            full_url,
            ..release
        })
    }

    /// Public URL of the front cover of a release (after redirects), or `None` when the
    /// Cover Art Archive has none. Used for Discord, which needs a direct public image URL.
    pub async fn release_front_url(&self, mbid: &str) -> Option<String> {
        ensure_safe_token(mbid).ok()?;
        let url = format!("https://coverartarchive.org/release/{mbid}/front-500");
        let request = self.http.client().ok()?.head(&url);
        self.note_sent();
        let resp = tokio::time::timeout(FAST_SEARCH_TIMEOUT, request.send())
            .await
            .ok()?
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let final_url = resp.url().as_str();
        final_url
            .starts_with("https://")
            .then(|| final_url.to_string())
    }
}
