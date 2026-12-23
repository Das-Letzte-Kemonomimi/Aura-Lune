use super::{ActiveRadioContext, PLAYBACK_STATION_FALLBACK};
use crate::AppState;
use domain::PlaybackState;
use metadata::AlbumLookupContext;
use serde_json::Value;
use std::sync::atomic::Ordering;
use std::time::Duration;
use tracing::debug;

const GENSOKYO_PLAYING_API: &str = "https://gensokyoradio.net/api/station/playing/";
const NIGHTWAVE_PLAZA_API: &str = "https://api.plaza.one/status";
const RADIO_API_TIMEOUT: Duration = Duration::from_secs(6);

/// Recognized radio stations that provide a JSON REST API for live artwork.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StationApiKind {
    GensokyoRadio,
    NightwavePlaza,
    None,
}

/// Song metadata and artwork URL returned by a station's REST API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StationNowPlaying {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub art_url: Option<String>,
}

/// Identifies whether a station exposes a supported REST metadata endpoint.
pub fn detect_station_api(station_id: &str, stream_url: &str) -> StationApiKind {
    let lower_id = station_id.trim().to_ascii_lowercase();
    let lower_url = stream_url.trim().to_ascii_lowercase();
    if lower_id == "gensokyo-radio" || lower_url.contains("gensokyoradio.net") {
        StationApiKind::GensokyoRadio
    } else if lower_id == "nightwave-plaza" || lower_url.contains("plaza.one") {
        StationApiKind::NightwavePlaza
    } else {
        StationApiKind::None
    }
}

/// Parses an ICY stream tag (`"Artist - Title"` or plain title) into `(artist, title)`.
pub fn parse_icy_tag(tag: &str, station_name: &str) -> (String, String) {
    let trimmed = tag.trim();
    if let Some((artist, title)) = trimmed.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (a.to_string(), t.to_string());
        }
    }
    let fallback_station = if station_name.trim().is_empty() {
        PLAYBACK_STATION_FALLBACK.to_string()
    } else {
        station_name.trim().to_string()
    };
    (fallback_station, trimmed.to_string())
}

/// Normalizes an `ALBUMART` value returned by Gensokyo Radio into a public HTTPS URL.
pub fn normalize_gensokyo_album_art(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("https://") {
        return Some(trimmed.to_string());
    }
    if let Some(rest) = trimmed.strip_prefix("http://") {
        return Some(format!("https://{rest}"));
    }
    if trimmed.starts_with('/') {
        return Some(format!("https://cdn.gensokyoradio.net{trimmed}"));
    }
    if trimmed.starts_with("images/") {
        return Some(format!("https://cdn.gensokyoradio.net/{trimmed}"));
    }
    if trimmed.contains('/') {
        return Some(format!(
            "https://cdn.gensokyoradio.net/images/albums/{trimmed}"
        ));
    }
    Some(format!(
        "https://cdn.gensokyoradio.net/images/albums/500/{trimmed}"
    ))
}

/// Extracts track info and cover art URL from `https://api.plaza.one/status`.
pub fn parse_nightwave_plaza_status(json: &Value) -> Option<StationNowPlaying> {
    let song = json.get("song")?;
    let title = song
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let artist = song
        .get("artist")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let album = song
        .get("album")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let art_url = song
        .get("artwork_src")
        .or_else(|| song.get("artwork_sm_src"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if let Some(rest) = s.strip_prefix("http://") {
                format!("https://{rest}")
            } else {
                s.to_string()
            }
        })
        .filter(|s| s.starts_with("https://"));

    if title.is_empty() && artist.is_empty() && art_url.is_none() {
        return None;
    }
    Some(StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    })
}

/// Extracts track info and cover art URL from `https://gensokyoradio.net/api/station/playing/`.
pub fn parse_gensokyo_playing(json: &Value) -> Option<StationNowPlaying> {
    let song = json.get("SONGINFO")?;
    let title = song
        .get("TITLE")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let artist = song
        .get("ARTIST")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let album = song
        .get("ALBUM")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    let art_url = json
        .get("MISC")
        .and_then(|m| m.get("ALBUMART"))
        .and_then(|v| v.as_str())
        .and_then(normalize_gensokyo_album_art)
        .filter(|s| s.starts_with("https://"));

    if title.is_empty() && artist.is_empty() && art_url.is_none() {
        return None;
    }
    Some(StationNowPlaying {
        title,
        artist,
        album,
        art_url,
    })
}

async fn resolve_default_mpris_art(state: &AppState, ctx: &ActiveRadioContext) -> Option<String> {
    if let Some(ref local_or_media) = ctx.default_cover_url {
        if crate::media_protocol::is_media_url(local_or_media) {
            if let Some(resolved) =
                super::resolve_art_url_for_mpris(state, Some(local_or_media)).await
            {
                return Some(resolved);
            }
        }
    }
    ctx.default_discord_cover_url.clone()
}

fn update_discord_radio_track(
    state: &AppState,
    title: String,
    artist: String,
    album: String,
    art_url: Option<String>,
) {
    let Some(discord) = &state.integrations.discord_rpc else {
        return;
    };
    discord.update_track(desktop_integration::DiscordTrackInfo {
        title,
        artist,
        album,
        duration_ms: 0,
        art_url,
    });
    let cur_state = state.engine.state();
    let effective_state = if cur_state == PlaybackState::Stopped {
        PlaybackState::Playing
    } else {
        cur_state
    };
    discord.update_playback_status(effective_state, 0, 0);
}

fn update_mpris_radio_track(
    state: &AppState,
    title: String,
    artist: String,
    album: String,
    art_url: Option<String>,
) {
    state
        .integrations
        .media_controls
        .update_track(desktop_integration::MediaTrackInfo {
            title,
            artist,
            album,
            duration_ms: 0,
            art_url,
        });
}

/// Syncs initial station metadata and default artwork immediately after `load_radio_stream`.
pub fn sync_initial_station_and_spawn_api(state: &AppState, ctx: ActiveRadioContext) {
    update_discord_radio_track(
        state,
        ctx.station_name.clone(),
        ctx.station_name.clone(),
        PLAYBACK_STATION_FALLBACK.to_string(),
        ctx.default_discord_cover_url.clone(),
    );

    if state.integrations.media_controls.is_active() {
        let state_c = state.clone();
        let ctx_c = ctx.clone();
        let m = std::sync::Arc::clone(&state.integrations.media_controls);
        state.rt.spawn(async move {
            let art_url = resolve_default_mpris_art(&state_c, &ctx_c).await;
            m.update_track(desktop_integration::MediaTrackInfo {
                title: ctx_c.station_name.clone(),
                artist: ctx_c.station_name.clone(),
                album: PLAYBACK_STATION_FALLBACK.to_string(),
                duration_ms: 0,
                art_url,
            });
            m.update_playback_status(PlaybackState::Playing);
        });
    }

    if detect_station_api(&ctx.station_id, &ctx.stream_url) != StationApiKind::None {
        spawn_radio_cover_resolution(
            state,
            ctx,
            String::new(),
            String::new(),
            String::new(),
            true,
        );
    }
}

/// Handles a live stream ICY metadata update: updates Discord/MPRIS immediately with cached or
/// default station art, then resolves song-specific art online if needed.
pub fn handle_radio_tag_update(state: &AppState, station_name: &str, tag: &str) {
    let Some(ctx) = bump_radio_tag_seq(state) else {
        return;
    };

    if let Ok(mut radio) = state.radio.lock() {
        radio.latest_cover = None;
    }

    let station = if !ctx.station_name.trim().is_empty() {
        ctx.station_name.clone()
    } else if !station_name.trim().is_empty() {
        station_name.trim().to_string()
    } else {
        PLAYBACK_STATION_FALLBACK.to_string()
    };

    let (parsed_artist, parsed_title) = parse_icy_tag(tag, &station);
    let has_song_split = tag.contains(" - ");
    let is_station_banner = tag.trim().eq_ignore_ascii_case(&station);

    let cache_key = if has_song_split && !is_station_banner {
        format!(
            "{}---{}",
            parsed_artist.trim().to_lowercase(),
            parsed_title.trim().to_lowercase()
        )
    } else {
        String::new()
    };

    let cached_art = if !cache_key.is_empty() {
        state
            .integrations
            .discord_covers
            .read()
            .ok()
            .and_then(|c| c.get(&cache_key).map(str::to_string))
    } else {
        None
    };

    if let Some(ref hit) = cached_art {
        if let Ok(mut radio) = state.radio.lock() {
            if radio
                .active
                .as_ref()
                .is_some_and(|c| c.stream_id == ctx.stream_id && c.tag_seq == ctx.tag_seq)
            {
                radio.latest_cover = Some((ctx.stream_id, hit.clone()));
            }
        }
        update_discord_radio_track(
            state,
            parsed_title.clone(),
            parsed_artist.clone(),
            station.clone(),
            Some(hit.clone()),
        );
        update_mpris_radio_track(
            state,
            parsed_title,
            parsed_artist,
            station,
            Some(hit.clone()),
        );
        return;
    }

    update_discord_radio_track(
        state,
        parsed_title.clone(),
        parsed_artist.clone(),
        station.clone(),
        ctx.default_discord_cover_url.clone(),
    );

    if state.integrations.media_controls.is_active() {
        let state_c = state.clone();
        let ctx_c = ctx.clone();
        let title_c = parsed_title.clone();
        let artist_c = parsed_artist.clone();
        let album_c = station.clone();
        let m = std::sync::Arc::clone(&state.integrations.media_controls);
        state.rt.spawn(async move {
            let fallback_art = resolve_default_mpris_art(&state_c, &ctx_c).await;
            if is_radio_tag_current(&state_c, ctx_c.stream_id, ctx_c.tag_seq) {
                m.update_track(desktop_integration::MediaTrackInfo {
                    title: title_c,
                    artist: artist_c,
                    album: album_c,
                    duration_ms: 0,
                    art_url: fallback_art,
                });
            }
        });
    }

    let api_kind = detect_station_api(&ctx.station_id, &ctx.stream_url);
    let should_search = api_kind != StationApiKind::None || (!is_station_banner && has_song_split);
    if should_search && !parsed_artist.trim().is_empty() && !parsed_title.trim().is_empty() {
        spawn_radio_cover_resolution(state, ctx, parsed_artist, parsed_title, cache_key, false);
    }
}

fn bump_radio_tag_seq(state: &AppState) -> Option<ActiveRadioContext> {
    let mut radio = state
        .radio
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let ctx = radio.active.as_mut()?;
    ctx.tag_seq = ctx.tag_seq.saturating_add(1);
    Some(ctx.clone())
}

fn is_radio_tag_current(state: &AppState, stream_id: u64, tag_seq: u64) -> bool {
    state
        .radio
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .active
        .as_ref()
        .is_some_and(|c| c.stream_id == stream_id && c.tag_seq == tag_seq)
}

async fn fetch_station_now_playing(kind: StationApiKind) -> Option<StationNowPlaying> {
    let url = match kind {
        StationApiKind::GensokyoRadio => GENSOKYO_PLAYING_API,
        StationApiKind::NightwavePlaza => NIGHTWAVE_PLAZA_API,
        StationApiKind::None => return None,
    };
    let client = metadata::http::build_client(RADIO_API_TIMEOUT);
    let resp = tokio::time::timeout(RADIO_API_TIMEOUT, client.get(url).send())
        .await
        .ok()?
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let json: Value = resp.json().await.ok()?;
    match kind {
        StationApiKind::GensokyoRadio => parse_gensokyo_playing(&json),
        StationApiKind::NightwavePlaza => parse_nightwave_plaza_status(&json),
        StationApiKind::None => None,
    }
}

async fn validate_remote_art_url(url: Option<String>) -> Option<String> {
    let candidate = url?.trim().to_string();
    if candidate.is_empty() {
        return None;
    }
    metadata::net_guard::ensure_public_https_url(&candidate)
        .await
        .ok()?;
    Some(candidate)
}

fn spawn_radio_cover_resolution(
    state: &AppState,
    ctx: ActiveRadioContext,
    initial_artist: String,
    initial_title: String,
    cache_key: String,
    initial_station_fetch: bool,
) {
    let state_bg = state.clone();
    state.rt.spawn(async move {
        let api_kind = detect_station_api(&ctx.station_id, &ctx.stream_url);
        let station_meta = if api_kind != StationApiKind::None {
            fetch_station_now_playing(api_kind).await
        } else {
            None
        };

        if !is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
            return;
        }

        let (artist, title, album, api_art) = match station_meta {
            Some(ref meta) => {
                let a = if meta.artist.is_empty() {
                    initial_artist.clone()
                } else {
                    meta.artist.clone()
                };
                let t = if meta.title.is_empty() {
                    initial_title.clone()
                } else {
                    meta.title.clone()
                };
                (a, t, meta.album.clone(), meta.art_url.clone())
            }
            None => (
                initial_artist.clone(),
                initial_title.clone(),
                String::new(),
                None,
            ),
        };

        // If the station API provided song details before any ICY tag arrived, surface them cleanly.
        if initial_station_fetch && !artist.is_empty() && !title.is_empty() {
            if let Ok(mut radio) = state_bg.radio.lock() {
                if radio.latest_tag.is_none() {
                    radio.latest_tag = Some(format!("{artist} - {title}"));
                }
            }
        }

        let mut resolved_art = validate_remote_art_url(api_art).await;

        if resolved_art.is_none() && !artist.is_empty() && !title.is_empty() {
            let lookup_ctx = AlbumLookupContext::default();
            let candidate = state_bg
                .cover_archive
                .find_best_cover_for_album(
                    &album,
                    &artist,
                    Some(&title),
                    &lookup_ctx,
                    Some(&state_bg.mb),
                )
                .await
                .map(|c| {
                    if c.full_url.is_empty() {
                        c.thumbnail_url
                    } else {
                        c.full_url
                    }
                });
            resolved_art = validate_remote_art_url(candidate).await;
        }

        if !is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
            return;
        }

        let Some(art_url) = resolved_art else {
            debug!(
                "No song-specific cover found for radio stream '{}' ('{} - {}'); keeping station fallback",
                ctx.station_name, artist, title
            );
            if initial_station_fetch && !artist.is_empty() && !title.is_empty() {
                update_discord_radio_track(
                    &state_bg,
                    title.clone(),
                    artist.clone(),
                    ctx.station_name.clone(),
                    ctx.default_discord_cover_url.clone(),
                );
                let fallback_mpris = resolve_default_mpris_art(&state_bg, &ctx).await;
                if is_radio_tag_current(&state_bg, ctx.stream_id, ctx.tag_seq) {
                    update_mpris_radio_track(
                        &state_bg,
                        title,
                        artist,
                        ctx.station_name.clone(),
                        fallback_mpris,
                    );
                }
            }
            return;
        };

        if let Ok(mut radio) = state_bg.radio.lock() {
            radio.latest_cover = Some((ctx.stream_id, art_url.clone()));
        }

        let effective_cache_key = if !cache_key.is_empty() {
            cache_key
        } else if !artist.is_empty() && !title.is_empty() {
            format!(
                "{}---{}",
                artist.trim().to_lowercase(),
                title.trim().to_lowercase()
            )
        } else {
            String::new()
        };
        if !effective_cache_key.is_empty() {
            if let Ok(mut cache) = state_bg.integrations.discord_covers.write() {
                cache.insert(effective_cache_key, art_url.clone());
            }
        }

        let display_title = if title.is_empty() {
            ctx.station_name.clone()
        } else {
            title
        };
        let display_artist = if artist.is_empty() {
            ctx.station_name.clone()
        } else {
            artist
        };

        update_discord_radio_track(
            &state_bg,
            display_title.clone(),
            display_artist.clone(),
            ctx.station_name.clone(),
            Some(art_url.clone()),
        );
        update_mpris_radio_track(
            &state_bg,
            display_title,
            display_artist,
            ctx.station_name.clone(),
            Some(art_url),
        );
    });
}

/// Allocates a fresh monotonic radio stream id.
pub fn next_stream_id() -> u64 {
    static NEXT_STREAM_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    NEXT_STREAM_ID.fetch_add(1, Ordering::Relaxed)
}
