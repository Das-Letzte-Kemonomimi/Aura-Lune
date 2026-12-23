//! Blocking lofty tag extraction and cached cover resolution for a single audio file.

use crate::cover_finder::{ScanContext, resolve_cover_art_cached};
use crate::flac_md5::read_flac_audio_md5;
use crate::scanner::LibraryError;
use domain::genre::join_genres;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use std::fs::File;
use std::io::{BufReader, Seek};
use std::path::Path;
use storage::{CURRENT_TAG_VERSION, ScannedTrack, TrackRecord};

struct BasicAlbumTags {
    artist: String,
    album_name: String,
    /// Provisional album artist: the `ALBUMARTIST` tag, else the track artist. The library
    /// refresh and the post-scan reconcile replace it with the per-folder resolution.
    album_artist: String,
    /// The raw `ALBUMARTIST` tag, `None` when absent.
    album_artist_tag: Option<String>,
}

fn extract_basic_album_tags(tag: Option<&lofty::tag::Tag>) -> BasicAlbumTags {
    // Vorbis and APE tags may carry several ARTIST items: join them so credit parsing splits them.
    let artist = tag
        .map(|t| {
            t.get_strings(ItemKey::TrackArtist)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join("; ")
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Unknown Artist".to_string());
    let album_name = tag
        .and_then(|t| t.album())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Unknown Album".to_string());
    // Album artist (ALBUMARTIST tag): for compilations it differs from the track artist.
    // Without the tag the album is grouped by the track artist.
    let album_artist_tag = tag
        .and_then(|t| t.get_string(ItemKey::AlbumArtist))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let album_artist = album_artist_tag.clone().unwrap_or_else(|| artist.clone());
    BasicAlbumTags {
        artist,
        album_name,
        album_artist,
        album_artist_tag,
    }
}

fn parse_four_digit_year(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() < 4 || !bytes[..4].iter().all(u8::is_ascii_digit) {
        return None;
    }
    // SAFETY/UTF-8: all 4 leading bytes are ASCII digits, so `0..4` is a valid char boundary.
    let year: i64 = trimmed[..4].parse().ok()?;
    (1000..=9999).contains(&year).then_some(year)
}

/// Extracts the release year from a lofty tag, falling back to raw year/date string keys
/// when `Accessor::date()` cannot parse the tag's format.
pub(crate) fn extract_track_year(tag: Option<&lofty::tag::Tag>) -> Option<i64> {
    let t = tag?;
    t.date()
        .map(|d| i64::from(d.year))
        .filter(|&y| (1..=9999).contains(&y))
        .or_else(|| {
            [
                ItemKey::Year,
                ItemKey::RecordingDate,
                ItemKey::OriginalReleaseDate,
            ]
            .into_iter()
            .find_map(|key| t.get_string(key).and_then(parse_four_digit_year))
        })
}

/// Blocking read of one file's tags (lofty) and cover, reusing scan-wide album/dir caches.
pub(crate) fn read_track_file_cached(
    cache_dir: &Path,
    file_path: &Path,
    canonical_path: &str,
    file_size: i64,
    modified_time: i64,
    scan_root: Option<&Path>,
    ctx: &ScanContext,
) -> Result<ScannedTrack, LibraryError> {
    let parent = file_path.parent();
    let skip_cover = ctx.should_skip_embedded_cover(parent);
    let mut file = BufReader::new(File::open(file_path)?);
    // Read from the same open file, before the tags.
    let audio_md5 = if domain::paths::has_allowed_extension(file_path, &["flac"]) {
        let md5 = read_flac_audio_md5(&mut file);
        file.rewind()?;
        md5
    } else {
        None
    };
    let probe = match FileType::from_path(file_path) {
        Some(file_type) => Probe::with_file_type(file, file_type),
        None => Probe::new(file),
    };
    let mut tagged_file = probe
        .options(ParseOptions::new().read_cover_art(!skip_cover))
        .read()?;

    let mut tag_ref = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag());
    let mut basic = extract_basic_album_tags(tag_ref);

    ctx.record_dir_album(parent, &basic.album_name, &basic.album_artist);
    let mut already_has_cover = ctx.has_album_cover(&basic.album_name, &basic.album_artist);
    if skip_cover && !already_has_cover {
        ctx.mark_dir_mixed(parent);
        tagged_file = Probe::open(file_path)?
            .options(ParseOptions::new().read_cover_art(true))
            .read()?;
        tag_ref = tagged_file
            .primary_tag()
            .or_else(|| tagged_file.first_tag());
        basic = extract_basic_album_tags(tag_ref);
        already_has_cover = ctx.has_album_cover(&basic.album_name, &basic.album_artist);
    }

    let properties = tagged_file.properties();
    let duration_ms = properties.duration().as_millis() as i64;
    let sample_rate = properties.sample_rate().unwrap_or(44100) as i64;
    let channels = properties.channels().unwrap_or(2) as i64;
    let bit_depth = properties.bit_depth().map(|b| b as i64);

    let format = file_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("AUDIO")
        .to_uppercase();

    let tag = tag_ref;
    let title = tag
        .as_ref()
        .and_then(|t| t.title())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            file_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Unknown Track")
                .to_string()
        });

    let track_no = tag.as_ref().and_then(|t| t.track()).map(|t| t as i64);
    let disc_no = tag.as_ref().and_then(|t| t.disk()).map(|d| d as i64);
    let year = extract_track_year(tag);
    // A file may carry several GENRE or COMPOSER fields: keep them all.
    let genre = tag
        .as_ref()
        .and_then(|t| join_genres(t.get_strings(ItemKey::Genre)));
    let composer = tag
        .as_ref()
        .and_then(|t| join_genres(t.get_strings(ItemKey::Composer)));

    // Cover detection: 1. embedded, 2. folder / ancestor root (skipped when album already has art).
    let cover_path = if already_has_cover {
        None
    } else {
        let resolved = resolve_cover_art_cached(cache_dir, file_path, tag, scan_root, ctx);
        if resolved.is_some() {
            ctx.mark_album_cover(basic.album_name.clone(), basic.album_artist.clone());
        }
        resolved
    };

    let release_mbid = tag
        .as_ref()
        .and_then(|t| t.get_string(ItemKey::MusicBrainzReleaseId))
        .map(|s| s.trim().to_string())
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 64
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });

    let bpm = tag
        .as_ref()
        .and_then(|t| t.get_string(ItemKey::Bpm))
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|&b| (40.0..=280.0).contains(&b))
        .map(|b| (b * 10.0).round() / 10.0);

    let initial_key = tag
        .as_ref()
        .and_then(|t| t.get_string(ItemKey::InitialKey))
        .map(|s| s.to_string());

    let replaygain_track_gain = tag
        .as_ref()
        .and_then(|t| t.get_string(ItemKey::ReplayGainTrackGain))
        .and_then(|s| {
            s.trim_end_matches(" dB")
                .trim_end_matches("dB")
                .trim()
                .parse::<f64>()
                .ok()
        });

    let replaygain_track_peak = tag
        .as_ref()
        .and_then(|t| t.get_string(ItemKey::ReplayGainTrackPeak))
        .and_then(|s| s.trim().parse::<f64>().ok());

    let is_compilation = tag
        .and_then(|t| t.get_string(ItemKey::FlagCompilation))
        .is_some_and(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"));

    let record = TrackRecord {
        id: 0,
        path: canonical_path.to_string(),
        title,
        artist: basic.artist,
        album_artist: Some(basic.album_artist.clone()),
        album_id: None,
        disc_no,
        track_no,
        duration_ms,
        format,
        sample_rate,
        channels,
        bit_depth,
        file_size,
        modified_time,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        bpm,
        initial_key,
        replaygain_track_gain,
        replaygain_track_peak,
        rating: None,
        added_at: None,
        genre,
        tag_version: Some(CURRENT_TAG_VERSION),
        album_artist_tag: basic.album_artist_tag,
        is_compilation: Some(is_compilation),
        audio_md5,
        year,
        composer,
        source: None,
        source_url: None,
    };

    Ok(ScannedTrack {
        record,
        album_title: basic.album_name,
        album_artist: basic.album_artist,
        year,
        cover_path,
        release_mbid,
    })
}
