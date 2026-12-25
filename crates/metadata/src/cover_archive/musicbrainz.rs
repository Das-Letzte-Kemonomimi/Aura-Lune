//! Covers of MusicBrainz releases from the Cover Art Archive.

use super::*;

impl CoverArtArchiveClient {
    /// Looks releases up on MusicBrainz and checks the Cover Art Archive concurrently for all
    /// qualifying releases. Used for anime/game soundtracks, niche releases, and homonym disambiguation.
    pub(super) async fn query_musicbrainz_covers_with_context(
        &self,
        mb: &MusicBrainzClient,
        album: &str,
        artist: &str,
        ctx: &AlbumLookupContext,
    ) -> Vec<CoverCandidateDto> {
        let Ok(releases) = mb
            .search_releases_with_context(album, artist, &ctx.sample_tracks)
            .await
        else {
            return Vec::new();
        };

        let mut seen_release_keys = HashSet::new();
        let mut selected = Vec::new();
        for release in releases {
            if selected.len() >= MAX_MB_RELEASES {
                break;
            }
            let release_year = release
                .date
                .as_deref()
                .and_then(|d| d.get(..4))
                .and_then(|y| y.parse::<i64>().ok());
            let cand_ctx = CandidateContext {
                title: &release.title,
                artist: &release.artist,
                year: release_year,
                track_count: release.track_count,
                release_mbid: Some(&release.mbid),
            };
            let score = cover_query::match_score_with_context(album, artist, ctx, &cand_ctx);
            if score < MIN_MB_RELEASE_SCORE {
                continue;
            }
            let dedup_key = (
                cover_query::normalize(&release.title),
                cover_query::normalize(&release.artist),
                release.track_count,
            );
            if !seen_release_keys.insert(dedup_key) {
                continue;
            }
            selected.push(release);
        }

        let mut join_set = JoinSet::new();
        for release in selected {
            let this = self.clone();
            join_set.spawn(async move { this.caa_front_candidate(&release).await });
        }

        let mut out = Vec::new();
        while let Some(res) = join_set.join_next().await {
            if let Ok(Some(cand)) = res {
                out.push(cand);
            }
        }
        out
    }

    /// Reads the Cover Art Archive index of a release. `None` when it has no images.
    async fn caa_front_candidate(
        &self,
        release: &ReleaseCandidateDto,
    ) -> Option<CoverCandidateDto> {
        ensure_safe_token(&release.mbid).ok()?;
        let url = format!("https://coverartarchive.org/release/{}", release.mbid);
        let json = self.get_json(&url).await?;
        let images = json.get("images")?.as_array()?;
        let image = images
            .iter()
            .find(|i| i.get("front").and_then(|f| f.as_bool()) == Some(true))
            .or_else(|| images.first())?;
        let https = |s: &str| s.replacen("http://", "https://", 1);
        let full = https(image.get("image")?.as_str()?);
        let thumb = image
            .get("thumbnails")
            .and_then(|t| t.get("500").or_else(|| t.get("large")))
            .and_then(|t| t.as_str())
            .map(https)
            .unwrap_or_else(|| full.clone());
        let release_year = release
            .date
            .as_deref()
            .and_then(|d| d.get(..4))
            .and_then(|y| y.parse::<i64>().ok());
        Some(CoverCandidateDto {
            source: "Cover Art Archive".to_string(),
            title: release.title.clone(),
            artist: release.artist.clone(),
            thumbnail_url: thumb,
            full_url: full,
            width: None,
            height: None,
            match_score: 0,
            release_mbid: Some(release.mbid.clone()),
            release_year,
            track_count: release.track_count,
            tracklist_url: None,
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
