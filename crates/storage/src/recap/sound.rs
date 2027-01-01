//! What the music sounds like (tempo, key, era) and how it is delivered (format, hi-res, DSP).

use super::dto::{
    BpmBucketDto, DecadeDto, DspUsageDto, KeyCountDto, RecapAudiophileDto, RecapSoundDto,
    ReleaseYearDto,
};
use super::share;
use crate::StorageError;
use domain::CamelotKey;
use domain::recap_range::ResolvedRange;
use sqlx::SqliteConnection;
use std::cmp::Reverse;
use std::collections::BTreeMap;

/// A DSP value this close to neutral (1.0 tempo, 0 semitones) counts as "off".
const DSP_EPSILON: f64 = 0.001;

/// Median of values given as ascending `(value, count)` pairs. Unlike the mean, a few very
/// slow or fast tracks do not move it.
fn median(values: &[(f64, i64)]) -> Option<f64> {
    let total: i64 = values.iter().map(|&(_, count)| count).sum();
    let nth = |n: i64| {
        let mut seen = 0;
        values.iter().find_map(|&(value, count)| {
            seen += count;
            (n < seen).then_some(value)
        })
    };
    if total == 0 {
        return None;
    }
    Some((nth((total - 1) / 2)? + nth(total / 2)?) / 2.0)
}

pub(super) async fn recap_sound(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<RecapSoundDto, StorageError> {
    let counted_plays: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM play_events WHERE started_at >= ?1 AND started_at < ?2 AND counted = 1;",
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(&mut *conn)
    .await?;

    // BPM comes from the tag, falling back to the chord analysis cache (one row per track).
    let bpm_rows: Vec<(f64, i64)> = sqlx::query_as(
        r#"
        SELECT CAST(COALESCE(NULLIF(t.bpm, 0), c.bpm) AS REAL) AS tempo, COUNT(*)
        FROM play_events e
        JOIN tracks t ON t.id = e.track_id
        LEFT JOIN track_chords c ON c.track_id = t.id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
          AND COALESCE(NULLIF(t.bpm, 0), c.bpm) > 0
        GROUP BY tempo ORDER BY tempo;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;
    let mut bpm_buckets: BTreeMap<i64, i64> = BTreeMap::new();
    for &(bpm, plays) in &bpm_rows {
        *bpm_buckets.entry((bpm / 10.0) as i64 * 10).or_insert(0) += plays;
    }

    // Keys likewise; files spell the same key in many ways, so the names are read here.
    let key_rows: Vec<(Option<String>, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT t.initial_key, c.camelot, COUNT(*)
        FROM play_events e
        JOIN tracks t ON t.id = e.track_id
        LEFT JOIN track_chords c ON c.track_id = t.id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
          AND COALESCE(t.initial_key, c.camelot) IS NOT NULL
        GROUP BY t.initial_key, c.camelot;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;
    let mut key_plays: BTreeMap<String, i64> = BTreeMap::new();
    for (tag, analysed, plays) in key_rows {
        let read = |name: Option<String>| CamelotKey::parse(&name?);
        if let Some(key) = read(tag).or_else(|| read(analysed)) {
            *key_plays.entry(key.to_string()).or_insert(0) += plays;
        }
    }
    let mut keys: Vec<KeyCountDto> = key_plays
        .into_iter()
        .map(|(key, plays)| KeyCountDto { key, plays })
        .collect();
    keys.sort_by_key(|key| Reverse(key.plays));

    let release_years: Vec<ReleaseYearDto> = sqlx::query_as(
        r#"
        SELECT COALESCE(NULLIF(t.year, 0), a.year) AS year, COUNT(*) AS plays
        FROM play_events e
        JOIN tracks t ON t.id = e.track_id
        LEFT JOIN albums a ON a.id = t.album_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2 AND e.counted = 1
          AND COALESCE(NULLIF(t.year, 0), a.year) > 0
        GROUP BY 1 ORDER BY 1;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    let mut decade_totals: BTreeMap<i64, i64> = BTreeMap::new();
    for year in &release_years {
        *decade_totals.entry(year.year / 10 * 10).or_insert(0) += year.plays;
    }

    let avg_track_ms: Option<f64> = sqlx::query_scalar(
        r#"
        SELECT AVG(track_duration_ms) FROM play_events
        WHERE started_at >= ?1 AND started_at < ?2 AND counted = 1 AND track_duration_ms > 0;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(&mut *conn)
    .await?;

    Ok(RecapSoundDto {
        bpm_histogram: bpm_buckets
            .into_iter()
            .map(|(start, plays)| BpmBucketDto { start, plays })
            .collect(),
        median_bpm: median(&bpm_rows),
        bpm_coverage: share(
            bpm_rows.iter().map(|&(_, plays)| plays).sum(),
            counted_plays,
        ),
        key_coverage: share(keys.iter().map(|key| key.plays).sum(), counted_plays),
        keys,
        decades: decade_totals
            .into_iter()
            .map(|(decade, plays)| DecadeDto { decade, plays })
            .collect(),
        release_years,
        avg_track_ms: avg_track_ms.map_or(0, |v| v.round() as i64),
    })
}

pub(super) async fn recap_audiophile(
    conn: &mut SqliteConnection,
    range: &ResolvedRange,
) -> Result<RecapAudiophileDto, StorageError> {
    let by_format = sqlx::query_as(
        r#"
        SELECT t.format AS label, SUM(e.listened_ms) AS ms
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2
        GROUP BY t.format ORDER BY ms DESC, t.format ASC;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    let sample_rates = sqlx::query_as(
        r#"
        SELECT CAST(t.sample_rate AS TEXT) AS label, SUM(e.listened_ms) AS ms
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2
        GROUP BY t.sample_rate ORDER BY ms DESC, t.sample_rate ASC;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(&mut *conn)
    .await?;

    // Hi-Res means 24-bit or a sample rate above 48 kHz.
    let (total_ms, hires_ms): (i64, i64) = sqlx::query_as(
        r#"
        SELECT COALESCE(SUM(e.listened_ms), 0),
               COALESCE(SUM(CASE WHEN COALESCE(t.bit_depth, 0) >= 24 OR t.sample_rate > 48000
                                 THEN e.listened_ms END), 0)
        FROM play_events e JOIN tracks t ON t.id = e.track_id
        WHERE e.started_at >= ?1 AND e.started_at < ?2;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(&mut *conn)
    .await?;

    let dsp: DspUsageDto = sqlx::query_as(
        r#"
        SELECT COALESCE(SUM(CASE WHEN ABS(tempo_ratio - 1.0) > ?3 THEN listened_ms END), 0) AS tempo_ms,
               COALESCE(SUM(CASE WHEN ABS(pitch_semitones) > ?3 THEN listened_ms END), 0) AS pitch_ms,
               COALESCE(SUM(CASE WHEN eq_enabled = 1 THEN listened_ms END), 0) AS eq_ms,
               COALESCE(SUM(CASE WHEN stems_active = 1 THEN listened_ms END), 0) AS stems_ms,
               COALESCE(SUM(CASE WHEN end_reason IS NOT 'legacy' THEN listened_ms END), 0) AS tracked_ms
        FROM play_events WHERE started_at >= ?1 AND started_at < ?2;
        "#,
    )
    .bind(range.from)
    .bind(range.to)
    .bind(DSP_EPSILON)
    .fetch_one(&mut *conn)
    .await?;

    Ok(RecapAudiophileDto {
        by_format,
        hires_share: share(hires_ms, total_ms),
        sample_rates,
        dsp,
    })
}
