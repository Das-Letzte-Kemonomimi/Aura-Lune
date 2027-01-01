//! Blocking lofty tag extraction and cached cover resolution for a single audio file.

use crate::cover_finder::{EmbeddedCover, ScanContext, resolve_cover_art_cached};
use crate::flac_md5::read_flac_audio_md5;
use crate::scanner::LibraryError;
use crate::walk::ScannedFile;
use domain::album_grouping::{UNKNOWN_ALBUM, UNKNOWN_ARTIST};
use domain::genre::join_genres;
use domain::release_year::release_year;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag};
use std::fs::File;
use std::io::{BufReader, Seek};
use std::path::Path;
use storage::{CURRENT_TAG_VERSION, ScannedTrack, TrackRecord};

/// The trimmed text of a field, `None` when it is missing or blank.
fn text(tag: Option<&Tag>, key: ItemKey) -> Option<&str> {
    let text = tag?.get_string(key)?.trim();
    (!text.is_empty()).then_some(text)
}

fn number(text: &str) -> Option<f64> {
    text.trim().parse().ok().filter(|n: &f64| n.is_finite())
}

/// Extracts the release year from a lofty tag, by the same rule as the tag editor.
pub(crate) fn extract_track_year(tag: Option<&Tag>) -> Option<i64> {
    let tag = tag?;
    release_year(
        tag.get_string(ItemKey::RecordingDate),
        tag.get_string(ItemKey::Year),
        tag.get_string(ItemKey::OriginalReleaseDate),
    )
    .map(i64::from)
}

fn is_release_id(id: &str) -> bool {
    id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Blocking read of one file's tags (lofty) and cover, reusing scan-wide album/dir caches.
pub(crate) fn read_track_file_cached(
    cache_dir: &Path,
    scanned: &ScannedFile,
    scan_root: Option<&Path>,
    ctx: &ScanContext,
) -> Result<ScannedTrack, LibraryError> {
    let path = scanned.path.as_path();
    let mut file = BufReader::new(File::open(path)?);
    // Read from the same open file, before the tags.
    let audio_md5 = if domain::paths::has_allowed_extension(path, &["flac"]) {
        let md5 = read_flac_audio_md5(&mut file);
        file.rewind()?;
        md5
    } else {
        None
    };
    let probe = match FileType::from_path(path) {
        Some(file_type) => Probe::with_file_type(file, file_type),
        None => Probe::new(file),
    };
    let tagged_file = probe
        .options(ParseOptions::new().read_cover_art(true))
        .read()?;
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag());
    let properties = tagged_file.properties();

    // Vorbis and APE tags may carry several ARTIST items: join them so credit parsing splits them.
    let artists: Vec<&str> = tag
        .into_iter()
        .flat_map(|t| t.get_strings(ItemKey::TrackArtist))
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .collect();
    let artist = if artists.is_empty() {
        UNKNOWN_ARTIST.to_string()
    } else {
        artists.join("; ")
    };
    // Kept as it is written: a trimmed title would move the songs of a padded one to a new album,
    // without the cover chosen for the old one.
    let album_title = tag
        .and_then(|t| t.get_string(ItemKey::AlbumTitle))
        .filter(|title| !title.trim().is_empty())
        .unwrap_or(UNKNOWN_ALBUM);
    // For compilations the album artist differs from the track artist. Without the tag it is
    // provisionally the track artist, until the library is regrouped.
    let album_artist_tag = text(tag, ItemKey::AlbumArtist).map(str::to_string);
    let album_artist = album_artist_tag.clone().unwrap_or_else(|| artist.clone());

    // Read for every song, also when the album has a cover: the songs of one may differ.
    let embedded = EmbeddedCover::of(tag);
    // Cover detection: 1. embedded, 2. folder / ancestor root (skipped when album already has art).
    let cover_path = if ctx.has_album_cover(album_title, &album_artist) {
        None
    } else {
        resolve_cover_art_cached(cache_dir, path, embedded.as_ref(), scan_root, ctx)
    };
    if cover_path.is_some() {
        ctx.mark_album_cover(album_title.to_string(), album_artist.clone());
    }

    let file_name =
        |part: Option<&std::ffi::OsStr>| part.and_then(|s| s.to_str()).map(String::from);
    let title = text(tag, ItemKey::TrackTitle)
        .map(str::to_string)
        .or_else(|| file_name(path.file_stem()))
        .unwrap_or_else(|| "Unknown Track".to_string());
    let gain = text(tag, ItemKey::ReplayGainTrackGain)
        .and_then(|gain| number(gain.trim_end_matches("dB")));
    let year = extract_track_year(tag);
    let record = TrackRecord {
        id: 0,
        path: scanned.path_str.clone(),
        title,
        artist,
        album_artist: Some(album_artist.clone()),
        album_id: None,
        disc_no: tag.and_then(Accessor::disk).map(i64::from),
        track_no: tag.and_then(Accessor::track).map(i64::from),
        duration_ms: properties.duration().as_millis() as i64,
        format: file_name(path.extension()).map_or("AUDIO".to_string(), |ext| ext.to_uppercase()),
        sample_rate: properties.sample_rate().map_or(44100, i64::from),
        channels: properties.channels().map_or(2, i64::from),
        bit_depth: properties.bit_depth().map(i64::from),
        file_size: scanned.file_size,
        modified_time: scanned.modified_time,
        is_favorite: None,
        play_count: None,
        last_played_at: None,
        total_play_time_ms: None,
        // MP3 and M4A files have a field for whole numbers only, which has a key of its own.
        bpm: text(tag, ItemKey::Bpm)
            .or_else(|| text(tag, ItemKey::IntegerBpm))
            .and_then(number)
            .filter(|bpm| (40.0..=280.0).contains(bpm))
            .map(|bpm| (bpm * 10.0).round() / 10.0),
        initial_key: text(tag, ItemKey::InitialKey).map(str::to_string),
        replaygain_track_gain: gain,
        replaygain_track_peak: text(tag, ItemKey::ReplayGainTrackPeak).and_then(number),
        rating: None,
        added_at: None,
        // A file may carry several GENRE or COMPOSER fields: keep them all.
        genre: tag.and_then(|t| join_genres(t.get_strings(ItemKey::Genre))),
        tag_version: Some(CURRENT_TAG_VERSION),
        album_artist_tag,
        is_compilation: Some(
            text(tag, ItemKey::FlagCompilation)
                .is_some_and(|flag| ["1", "true", "yes"].contains(&&*flag.to_ascii_lowercase())),
        ),
        audio_md5,
        year,
        composer: tag.and_then(|t| join_genres(t.get_strings(ItemKey::Composer))),
        source: None,
        source_url: None,
        cover_hash: embedded.map(|cover| cover.short_hash()),
    };
    Ok(ScannedTrack {
        record,
        album_title: album_title.to_string(),
        album_artist,
        year,
        cover_path,
        release_mbid: text(tag, ItemKey::MusicBrainzReleaseId)
            .filter(|id| is_release_id(id))
            .map(str::to_string),
    })
}
