//! AcoustID and Chromaprint (`fpcalc`) integration.
//!
//! Identifies untagged audio files acoustically from their waveform
//! (audio fingerprinting) and links them automatically
//! to MusicBrainz recordings and releases.

use crate::MetadataError;
use crate::http::{LazyClient, RateLimiter, send_with_retry_paced};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tracing::debug;

/// Default public AcoustID client key for open-source players.
pub const DEFAULT_ACOUSTID_CLIENT_KEY: &str = "v8pQ6oyB";
pub const ACOUSTID_API_URL: &str = "https://api.acoustid.org/v2/lookup";

/// A single metadata match from the AcoustID / MusicBrainz database.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TrackFingerprintMatchDto {
    pub acoustid: String,
    pub recording_mbid: Option<String>,
    pub release_mbid: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<i32>,
    pub track_no: Option<i32>,
    pub track_total: Option<i32>,
    pub disc_no: Option<i32>,
    pub score: u32,
}

/// Maximum `fpcalc` run time for a single file.
pub const FPCALC_TIMEOUT: Duration = Duration::from_secs(60);

#[cfg(target_os = "windows")]
fn fpcalc_command() -> tokio::process::Command {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = tokio::process::Command::new("fpcalc.exe");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[cfg(not(target_os = "windows"))]
fn fpcalc_command() -> tokio::process::Command {
    tokio::process::Command::new("fpcalc")
}

fn text(value: &Value) -> Option<String> {
    value.as_str().map(str::to_string)
}

fn number(value: &Value) -> Option<i32> {
    i32::try_from(value.as_i64()?).ok()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

/// The artist names of a recording or release: `A, B`.
fn joined_artists(entity: &Value) -> Option<String> {
    let names: Vec<&str> = list(&entity["artists"])
        .iter()
        .filter_map(|artist| artist["name"].as_str())
        .collect();
    Some(names.join(", ")).filter(|joined| !joined.is_empty())
}

/// A recording on one of its releases. `release` is null when none is known.
fn fingerprint_match(
    result: &Value,
    recording: &Value,
    release: &Value,
) -> Option<TrackFingerprintMatchDto> {
    let medium = &release["mediums"][0];
    Some(TrackFingerprintMatchDto {
        acoustid: text(&result["id"])?,
        recording_mbid: text(&recording["id"]),
        release_mbid: text(&release["id"]),
        title: text(&recording["title"])?,
        artist: joined_artists(recording).unwrap_or_else(|| "Unknown Artist".to_string()),
        album: text(&release["title"]),
        album_artist: joined_artists(release),
        year: number(&release["date"]["year"]),
        track_no: number(&medium["tracks"][0]["position"]),
        track_total: number(&release["track_count"]),
        disc_no: number(&medium["position"]),
        score: (result["score"].as_f64().unwrap_or(0.0) * 100.0).clamp(0.0, 100.0) as u32,
    })
}

/// AcoustID client for generating fingerprints and searching metadata.
#[derive(Clone, Debug)]
pub struct AcoustidClient {
    http: LazyClient,
    /// AcoustID: at most 3 requests per second (shared by client clones).
    limiter: Arc<RateLimiter>,
}

impl Default for AcoustidClient {
    fn default() -> Self {
        Self::new()
    }
}

impl AcoustidClient {
    pub fn new() -> Self {
        Self {
            http: LazyClient::new(Duration::from_secs(12)),
            limiter: Arc::new(RateLimiter::new(Duration::from_millis(340))),
        }
    }

    /// Generates a Chromaprint fingerprint and the duration with the `fpcalc` tool.
    pub async fn generate_fingerprint(path: &Path) -> Result<(f64, String), MetadataError> {
        if !path.exists() {
            return Err(MetadataError::AcoustId(format!(
                "Audio file does not exist: {}",
                path.display()
            )));
        }

        // Timeout: a hung fpcalc (e.g. a damaged file) does not block identification forever.
        // A path starting with `-` would be read by fpcalc as an option.
        let clean_path = domain::paths::strip_verbatim_prefix(path.to_path_buf());
        let path_arg = if clean_path.as_os_str().to_string_lossy().starts_with('-') {
            Path::new(".").join(&clean_path)
        } else {
            clean_path
        };
        let run = fpcalc_command()
            .arg("-json")
            .arg(&path_arg)
            .kill_on_drop(true)
            .output();
        let output = tokio::time::timeout(FPCALC_TIMEOUT, run)
            .await
            .map_err(|_| {
                MetadataError::AcoustId(format!(
                    "fpcalc did not finish within {} s",
                    FPCALC_TIMEOUT.as_secs()
                ))
            })?
            .map_err(|e| {
                MetadataError::AcoustId(format!(
                    "Failed to run 'fpcalc' (install Chromaprint / fpcalc): {e}"
                ))
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(MetadataError::AcoustId(format!(
                "'fpcalc' error: {}",
                stderr.trim()
            )));
        }

        let parsed: Value = serde_json::from_slice(&output.stdout).map_err(|e| {
            MetadataError::AcoustId(format!("Failed to parse the fpcalc output: {e}"))
        })?;
        let missing =
            |name: &str| MetadataError::AcoustId(format!("fpcalc returned no '{name}' field"));
        let duration = parsed["duration"]
            .as_f64()
            .ok_or_else(|| missing("duration"))?;
        let fingerprint = text(&parsed["fingerprint"]).ok_or_else(|| missing("fingerprint"))?;

        debug!(
            "Generated a Chromaprint fingerprint for {}: duration={:.1}s, fp_len={}",
            path.display(),
            duration,
            fingerprint.len()
        );

        Ok((duration, fingerprint))
    }

    /// Queries the AcoustID web service for metadata from a fingerprint and duration, with the
    /// user's own `client_key` if they have one.
    pub async fn lookup(
        &self,
        duration: f64,
        fingerprint: &str,
        client_key: Option<&str>,
    ) -> Result<Vec<TrackFingerprintMatchDto>, MetadataError> {
        let duration_secs = duration.round() as u64;
        let client_key = client_key
            .filter(|key| !key.trim().is_empty())
            .unwrap_or(DEFAULT_ACOUSTID_CLIENT_KEY);

        let params = [
            ("client", client_key),
            ("duration", &duration_secs.to_string()),
            ("fingerprint", fingerprint),
            ("meta", "recordings releases tracks"),
            ("format", "json"),
        ];

        let resp = send_with_retry_paced(
            self.http.client()?.post(ACOUSTID_API_URL).form(&params),
            &self.limiter,
        )
        .await?;

        if !resp.status().is_success() {
            return Err(MetadataError::AcoustId(format!(
                "AcoustID server returned HTTP status: {}",
                resp.status()
            )));
        }

        let body: Value = resp.json().await?;
        if let Some(error) = body.get("error") {
            let message = error["message"]
                .as_str()
                .unwrap_or("Unknown AcoustID error");
            return Err(MetadataError::AcoustId(message.to_string()));
        }
        Ok(Self::parse_acoustid_response(&body))
    }

    /// Parses the AcoustID JSON response into a list of candidates sorted by match score.
    pub fn parse_acoustid_response(json: &Value) -> Vec<TrackFingerprintMatchDto> {
        let mut matches = Vec::new();
        for result in list(&json["results"]) {
            for recording in list(&result["recordings"]) {
                // Without a release, at least the recording itself is listed.
                let releases = match list(&recording["releases"]) {
                    [] => &[Value::Null],
                    releases => releases,
                };
                let found = releases
                    .iter()
                    .filter_map(|release| fingerprint_match(result, recording, release));
                matches.extend(found);
            }
        }

        // Best score first, and only the best of the entries that look the same.
        matches.sort_by_key(|m| std::cmp::Reverse(m.score));
        let mut seen = HashSet::new();
        matches.retain(|m| {
            seen.insert((
                m.title.to_lowercase(),
                m.artist.to_lowercase(),
                m.album.as_deref().unwrap_or_default().to_lowercase(),
            ))
        });
        matches
    }
}
