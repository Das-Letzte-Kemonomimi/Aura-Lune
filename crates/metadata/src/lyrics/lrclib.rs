//! The open LRCLIB API: <https://lrclib.net/docs>.

use super::lrc::drop_leading_credits;
use super::lyricsfile::parse_lyricsfile;
use super::matching::{same_artist, same_title, similarity};
use super::{LyricLineDto, LyricsDto, parse_lrc_content};
use crate::error::MetadataError;
use crate::http::{BodyError, LazyClient, read_bounded_body, send_with_retry};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use std::time::Duration;
use tracing::debug;

const LRCLIB_URL: &str = "https://lrclib.net";
/// A search answer holds up to 20 full records, about 250 KB for a popular song.
const MAX_ANSWER_BYTES: u64 = 8 * 1024 * 1024;
/// Another recording of the song has another length; LRCLIB itself allows the same difference.
const MAX_DURATION_DIFF_SEC: f64 = 2.0;
/// Text similarity from which two records hold the same lyrics.
const SAME_LYRICS: f64 = 0.8;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    #[serde(default)]
    track_name: Option<String>,
    #[serde(default)]
    artist_name: Option<String>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: Option<bool>,
    #[serde(default)]
    plain_lyrics: Option<String>,
    #[serde(default)]
    synced_lyrics: Option<String>,
    #[serde(default)]
    lyricsfile: Option<String>,
}

/// How closely lyrics can be followed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Timing {
    None,
    Lines,
    Words,
}

fn timing(lyrics: &LyricsDto) -> Timing {
    if !lyrics.is_synced {
        Timing::None
    } else if lyrics.lines.iter().any(|line| line.words.len() > 1) {
        Timing::Words
    } else {
        Timing::Lines
    }
}

fn full_text(lyrics: &LyricsDto) -> String {
    if lyrics.lines.is_empty() {
        return lyrics.plain_lyrics.clone().unwrap_or_default();
    }
    let texts: Vec<&str> = lyrics.lines.iter().map(|line| line.text.as_str()).collect();
    texts.join("\n")
}

impl Record {
    fn is_instrumental(&self) -> bool {
        self.instrumental == Some(true)
    }

    /// The best lyrics in the record: with word times, else line times, else plain text.
    fn lyrics(&self) -> Option<LyricsDto> {
        let plain_lyrics = self
            .plain_lyrics
            .clone()
            .filter(|text| !text.trim().is_empty());
        let file = self.lyricsfile.as_deref().and_then(parse_lyricsfile);
        let (mut lines, language) = match file {
            Some(file) => (file.lines, file.language),
            None => (Vec::<LyricLineDto>::new(), None),
        };
        if lines.is_empty() {
            lines = parse_lrc_content(self.synced_lyrics.as_deref().unwrap_or_default());
        }
        drop_leading_credits(&mut lines);
        if lines.is_empty() && plain_lyrics.is_none() {
            return None;
        }
        Some(LyricsDto {
            is_synced: !lines.is_empty(),
            lines,
            plain_lyrics,
            source: "lrclib".to_string(),
            language,
        })
    }
}

fn instrumental() -> LyricsDto {
    LyricsDto {
        plain_lyrics: Some("♪ Instrumental (no lyrics) ♪".to_string()),
        source: "lrclib".to_string(),
        ..Default::default()
    }
}

/// What LRCLIB knows about a song.
#[derive(Debug)]
pub struct LrclibAnswer {
    pub lyrics: Option<LyricsDto>,
    /// False when a request failed on the way, so asking again may find better lyrics.
    pub complete: bool,
}

pub struct LrclibClient {
    client: LazyClient,
    base_url: String,
}

impl Default for LrclibClient {
    fn default() -> Self {
        Self::with_base_url(LRCLIB_URL)
    }
}

impl LrclibClient {
    pub fn with_base_url(base_url: impl Into<String>) -> Self {
        Self {
            client: LazyClient::new(Duration::from_secs(6)),
            base_url: base_url.into(),
        }
    }

    /// Looks the song up by its signature, then searches for a better timed record of the same
    /// lyrics when that one does not time the words.
    pub async fn find(
        &self,
        title: &str,
        artist: &str,
        album: Option<&str>,
        duration_sec: Option<f64>,
    ) -> Result<LrclibAnswer, MetadataError> {
        let duration = duration_sec.filter(|d| d.is_finite() && *d > 0.0);
        let mut query = vec![
            ("track_name", title.to_string()),
            ("artist_name", artist.to_string()),
        ];
        let search_query = query.clone();
        if let Some(album) = album.filter(|a| !a.is_empty()) {
            query.push(("album_name", album.to_string()));
        }
        if let Some(duration) = duration {
            query.push(("duration", (duration.round() as u64).to_string()));
        }

        let exact: Option<Record> = self.get_json("/api/get", &query).await?;
        if exact.as_ref().is_some_and(Record::is_instrumental) {
            return Ok(LrclibAnswer {
                lyrics: Some(instrumental()),
                complete: true,
            });
        }
        let base = exact.as_ref().and_then(Record::lyrics);
        // Without a length there is no telling a live version or a cover apart.
        let duration = duration.or(exact.as_ref().and_then(|record| record.duration));
        let (Some(duration), true) = (
            duration,
            base.as_ref().is_none_or(|b| timing(b) < Timing::Words),
        ) else {
            return Ok(LrclibAnswer {
                lyrics: base,
                complete: true,
            });
        };

        let found: Vec<Record> = match self.get_json("/api/search", &search_query).await {
            Ok(records) => records.unwrap_or_default(),
            Err(e) => {
                debug!("LRCLIB search failed, keeping the first answer: {e}");
                return Ok(LrclibAnswer {
                    lyrics: base,
                    complete: false,
                });
            }
        };
        Ok(LrclibAnswer {
            lyrics: choose(base, found, title, artist, duration),
            complete: true,
        })
    }

    /// `None` for "404 Not Found".
    async fn get_json<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, String)],
    ) -> Result<Option<T>, MetadataError> {
        let url = format!("{}{path}", self.base_url);
        let response = send_with_retry(self.client.client()?.get(url).query(query)).await?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let body = read_bounded_body(response.error_for_status()?, MAX_ANSWER_BYTES)
            .await
            .map_err(|e| match e {
                BodyError::TooLarge => {
                    MetadataError::Query("The lyrics answer is too large".into())
                }
                BodyError::Network(e) => e.into(),
            })?;
        Ok(Some(serde_json::from_slice(&body)?))
    }
}

/// The best timed lyrics among `found` that agree with `base`, or `base` itself.
///
/// The text has to match because records of the same song also hold parodies, romanised texts and
/// translations. Untimed or missing base lyrics may also give way to a record that another
/// upload confirms.
fn choose(
    base: Option<LyricsDto>,
    found: Vec<Record>,
    title: &str,
    artist: &str,
    duration: f64,
) -> Option<LyricsDto> {
    let mut candidates: Vec<(f64, String, LyricsDto)> = found
        .iter()
        .filter(|record| !record.is_instrumental())
        .filter(|record| same_title(title, record.track_name.as_deref().unwrap_or_default()))
        .filter(|record| same_artist(artist, record.artist_name.as_deref().unwrap_or_default()))
        .filter_map(|record| {
            let diff = (record.duration? - duration).abs();
            // Track lengths are rounded, so allow for the lost half second.
            (diff <= MAX_DURATION_DIFF_SEC + 0.5).then_some(())?;
            let lyrics = record.lyrics()?;
            Some((diff, full_text(&lyrics), lyrics))
        })
        .collect();
    // Best timing first, then the closest length.
    candidates.sort_by(|(diff_a, _, a), (diff_b, _, b)| {
        timing(b)
            .cmp(&timing(a))
            .then_with(|| diff_a.total_cmp(diff_b))
    });

    let base_timing = base.as_ref().map(timing);
    let better = |lyrics: &LyricsDto| base_timing.is_none_or(|b| timing(lyrics) > b);
    if let Some(base_text) = base.as_ref().map(full_text)
        && let Some((_, _, same)) = candidates
            .iter()
            .find(|(_, text, lyrics)| better(lyrics) && similarity(&base_text, text) >= SAME_LYRICS)
    {
        return Some(same.clone());
    }
    if base_timing.is_some_and(|b| b >= Timing::Lines) {
        return base;
    }

    let confirmed = candidates
        .iter()
        .enumerate()
        .position(|(i, (_, text, lyrics))| {
            better(lyrics)
                && candidates
                    .iter()
                    .enumerate()
                    .any(|(j, (_, other, _))| i != j && similarity(text, other) >= SAME_LYRICS)
        });
    match confirmed {
        Some(index) => Some(candidates.swap_remove(index).2),
        // A single unconfirmed upload is still better than nothing.
        None => base.or_else(|| candidates.into_iter().next().map(|(_, _, lyrics)| lyrics)),
    }
}
