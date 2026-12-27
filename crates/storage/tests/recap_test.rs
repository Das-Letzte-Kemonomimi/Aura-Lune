use domain::recap_range::{RecapRange, ResolvedRange, resolve};
use storage::{Database, PlayEventUpsert, TrackRecord};

/// 2024-03-01T00:00:00Z, a Friday.
const MARCH: i64 = 1_709_251_200;
const DAY: i64 = 86_400;

fn march() -> ResolvedRange {
    resolve(
        RecapRange::Month {
            year: 2024,
            month: 3,
        },
        MARCH + 40 * DAY,
        0,
    )
    .unwrap()
}

/// Noon UTC of the given day of March 2024 (day 0 is March 1st; negative values reach February).
fn day(n: i64) -> i64 {
    MARCH + n * DAY + 12 * 3600
}

fn track(n: i64, artist: &str) -> TrackRecord {
    TrackRecord {
        id: 0,
        path: format!("/music/track_{n}.flac"),
        title: format!("Track {n}"),
        artist: artist.to_string(),
        album_artist: None,
        album_id: None,
        disc_no: Some(1),
        track_no: Some(n),
        duration_ms: 240_000,
        format: "FLAC".to_string(),
        sample_rate: 44_100,
        channels: 2,
        bit_depth: Some(16),
        file_size: 25_000_000,
        modified_time: 1_700_000_000 + n,
        is_favorite: Some(false),
        play_count: Some(0),
        last_played_at: None,
        total_play_time_ms: Some(0),
        bpm: None,
        initial_key: None,
        replaygain_track_gain: None,
        replaygain_track_peak: None,
        rating: Some(0),
        added_at: None,
        genre: None,
        tag_version: None,
        album_artist_tag: None,
        is_compilation: None,
        audio_md5: None,
        year: None,
        composer: None,
        source: None,
        source_url: None,
        cover_hash: None,
    }
}

async fn db_with_tracks(artists: &[&str]) -> (Database, Vec<i64>) {
    let db = Database::new_in_memory().await.expect("in-memory db");
    let mut ids = Vec::new();
    for (i, artist) in artists.iter().enumerate() {
        ids.push(db.upsert_track(&track(i as i64 + 1, artist)).await.unwrap());
    }
    (db, ids)
}

/// A finished, counted play that listened `ms` milliseconds.
fn event(track_id: i64, started_at: i64, ms: i64) -> PlayEventUpsert {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(0);
    PlayEventUpsert {
        play_key: format!("recap-{}", SEQ.fetch_add(1, Ordering::Relaxed)),
        track_id,
        started_at,
        ended_at: Some(started_at + ms / 1000),
        utc_offset_min: 0,
        listened_ms: ms,
        track_duration_ms: 240_000,
        end_position_ms: Some(ms),
        end_reason: Some("completed".into()),
        counted: true,
        seek_count: 0,
        pause_count: 0,
        shuffle: false,
        loop_mode: Some("none".into()),
        dsp_engine: Some("Bypass".into()),
        tempo_ratio: Some(1.0),
        pitch_semitones: Some(0.0),
        eq_enabled: false,
        stems_active: false,
    }
}

async fn put(db: &Database, e: PlayEventUpsert) {
    db.upsert_play_event(&e).await.expect("write play event");
}

async fn sql(db: &Database, query: &str) {
    sqlx::query(sqlx::AssertSqlSafe(query))
        .execute(db.pool())
        .await
        .unwrap();
}

#[tokio::test]
async fn empty_history_returns_zeros_not_errors() {
    let (db, _) = db_with_tracks(&[]).await;
    let recap = db.get_recap(&march(), 0, MARCH).await.unwrap();

    assert_eq!(recap.totals.current.listened_ms, 0);
    assert_eq!(recap.totals.current.plays, 0);
    assert_eq!(recap.totals.avg_ms_per_active_day, 0);
    assert_eq!(recap.totals.days_in_range, 31);
    assert!(recap.totals.prev.is_none());
    assert!(recap.totals.listening_since.is_none());
    assert!(recap.tops.tracks.is_empty() && recap.tops.genres.is_empty());
    assert_eq!(recap.rhythm.by_hour, vec![0; 24]);
    assert_eq!(recap.rhythm.heatmap.len(), 7);
    assert!(recap.rhythm.peak_window.is_none() && recap.rhythm.peak_weekday.is_none());
    assert_eq!(recap.habits.sessions, 0);
    assert!(recap.habits.longest_session.is_none());
    assert_eq!(recap.habits.skip_rate, 0.0);
    assert!(recap.sound.median_bpm.is_none());
    assert_eq!(recap.library.total_tracks, 0);
    assert!(recap.milestones.is_empty() && recap.available_years.is_empty());

    let all = resolve(RecapRange::AllTime, MARCH, 0).unwrap();
    let recap = db.get_recap(&all, 0, MARCH).await.unwrap();
    assert_eq!(recap.totals.days_in_range, 0);
}

#[tokio::test]
async fn totals_tops_and_previous_period_comparison() {
    let (db, ids) = db_with_tracks(&["Artist A", "Artist A", "Artist B", "Artist B"]).await;
    let (t1, t2, t3, t4) = (ids[0], ids[1], ids[2], ids[3]);
    sql(&db, "UPDATE tracks SET genre = 'Rock' WHERE id IN (1, 2)").await;
    sql(&db, "UPDATE tracks SET genre = 'Jazz' WHERE id = 4").await;

    // March
    put(&db, event(t1, day(4), 200_000)).await;
    put(&db, event(t1, day(4) + 3600, 200_000)).await;
    put(&db, event(t1, day(5), 200_000)).await;
    put(&db, event(t2, day(5) + 7200, 100_000)).await;
    let mut skipped = event(t3, day(10), 30_000);
    skipped.counted = false;
    skipped.end_reason = Some("skipped".into());
    put(&db, skipped).await;
    put(&db, event(t4, day(12), 50_000)).await;
    // February (the previous period): t2 was the favourite.
    put(&db, event(t2, day(-20), 100_000)).await;
    put(&db, event(t2, day(-19), 100_000)).await;
    put(&db, event(t1, day(-18), 100_000)).await;
    // The history has to cover all of February for a fair comparison.
    put(&db, event(t2, day(-40), 100_000)).await;

    let recap = db.get_recap(&march(), 0, MARCH + 20 * DAY).await.unwrap();
    let totals = &recap.totals;
    assert_eq!(totals.current.listened_ms, 780_000);
    assert_eq!(totals.current.plays, 5, "the skipped play is not counted");
    assert_eq!(totals.current.distinct_tracks, 3);
    assert_eq!(totals.current.distinct_artists, 2);
    assert_eq!(totals.current.active_days, 4);
    assert_eq!(totals.avg_ms_per_active_day, 195_000);
    assert_eq!(
        totals.current.new_tracks, 1,
        "only t4 was never played before"
    );
    assert_eq!(totals.current.new_artists, 1, "Artist B is new");
    assert_eq!(totals.listening_since, Some(day(-40)));
    assert!(totals.has_baseline);
    assert_eq!((recap.prev_from, recap.prev_to), (MARCH - 29 * DAY, MARCH));

    let prev = totals.prev.as_ref().expect("previous period has history");
    assert_eq!((prev.listened_ms, prev.plays), (300_000, 3));

    let names: Vec<_> = recap.tops.tracks.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names, ["Track 1", "Track 2", "Track 4", "Track 3"]);
    let ranks: Vec<_> = recap.tops.tracks.iter().map(|t| t.prev_rank).collect();
    assert_eq!(ranks, [Some(2), Some(1), None, None], "t4 and t3 are new");
    assert_eq!(recap.tops.tracks[0].plays, 3);
    assert!((recap.tops.tracks[0].share - 600_000.0 / 780_000.0).abs() < 1e-9);

    let artists = &recap.tops.artists;
    assert_eq!(
        (artists[0].name.as_str(), artists[0].plays),
        ("Artist A", 4)
    );
    assert_eq!(artists[0].listened_ms, 700_000);
    assert_eq!(
        (artists[0].prev_rank, artists[1].prev_rank),
        (Some(1), None)
    );
    let genres: Vec<_> = recap
        .tops
        .genres
        .iter()
        .map(|g| (g.name.as_str(), g.plays))
        .collect();
    assert_eq!(genres, [("Rock", 4), ("Jazz", 1)]);
}

#[tokio::test]
async fn range_boundaries_are_inclusive_at_the_start_and_exclusive_at_the_end() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let range = march();
    put(&db, event(ids[0], range.prev_from - 1, 60_000)).await;
    put(&db, event(ids[0], range.from - 1, 60_000)).await;
    put(&db, event(ids[0], range.from, 60_000)).await;
    put(&db, event(ids[0], range.to - 1, 60_000)).await;
    put(&db, event(ids[0], range.to, 60_000)).await;

    let recap = db.get_recap(&range, 0, MARCH).await.unwrap();
    assert_eq!(recap.totals.current.plays, 2);
    assert_eq!(recap.totals.current.listened_ms, 120_000);
    let prev = recap.totals.prev.expect("the event just before the start");
    assert_eq!(prev.plays, 1);
}

#[tokio::test]
async fn streaks_cover_gaps_and_the_current_run() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let now = day(20);
    let range = resolve(RecapRange::Last30Days, now, 0).unwrap();
    // Days 20, 19, 18 (a run of three), a gap, then 15 and 14.
    for back in [0, 1, 2, 5, 6] {
        put(&db, event(ids[0], now - back * DAY, 60_000)).await;
    }
    let habits = db.get_recap(&range, 0, now).await.unwrap().habits;
    assert_eq!(habits.longest_streak_days, 3);
    assert_eq!(habits.current_streak_days, 3);

    // Last played yesterday: the streak is still alive; two days ago: it is over.
    let (db, ids) = db_with_tracks(&["A"]).await;
    for back in [1, 2] {
        put(&db, event(ids[0], now - back * DAY, 60_000)).await;
    }
    let habits = db.get_recap(&range, 0, now).await.unwrap().habits;
    assert_eq!(habits.current_streak_days, 2);
    let (db, ids) = db_with_tracks(&["A"]).await;
    put(&db, event(ids[0], now - 3 * DAY, 60_000)).await;
    let habits = db.get_recap(&range, 0, now).await.unwrap().habits;
    assert_eq!(
        (habits.longest_streak_days, habits.current_streak_days),
        (1, 0)
    );
}

#[tokio::test]
async fn the_current_streak_ignores_the_selected_range() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let now = day(20);
    for back in 0..12 {
        put(&db, event(ids[0], now - back * DAY, 60_000)).await;
    }
    let week = resolve(RecapRange::Last7Days, now, 0).unwrap();
    let habits = db.get_recap(&week, 0, now).await.unwrap().habits;
    assert_eq!(
        (habits.longest_streak_days, habits.current_streak_days),
        (7, 12)
    );
}

#[tokio::test]
async fn a_history_that_starts_too_late_gives_no_comparison_or_baseline() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    // The first play is ten days before March: February is covered only in part.
    put(&db, event(ids[0], day(-10), 60_000)).await;
    put(&db, event(ids[0], day(3), 60_000)).await;
    let totals = db.get_recap(&march(), 0, MARCH).await.unwrap().totals;
    assert!(totals.prev.is_none());
    assert!(!totals.has_baseline);
}

#[tokio::test]
async fn a_long_pause_does_not_join_sessions_and_brief_checks_are_left_out() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let mut paused = event(ids[0], day(3), 300_000);
    paused.ended_at = Some(day(3) + 10 * 3600); // left paused overnight
    put(&db, paused).await;
    put(&db, event(ids[0], day(3) + 10 * 3600, 300_000)).await;
    put(&db, event(ids[0], day(5), 1_200_000)).await;
    put(&db, event(ids[0], day(6), 5_000)).await;

    let habits = db.get_recap(&march(), 0, MARCH).await.unwrap().habits;
    assert_eq!((habits.sessions, habits.typical_session_ms), (3, 300_000));
}

#[tokio::test]
async fn sessions_split_after_more_than_thirty_minutes() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let t = day(3);
    put(&db, event(ids[0], t, 600_000)).await; // ends t + 600
    put(&db, event(ids[0], t + 2100, 300_000)).await; // 1500 s later: same session, ends t + 2400
    put(&db, event(ids[0], t + 4201, 120_000)).await; // 1801 s later: new session, ends t + 4321
    put(&db, event(ids[0], t + 6121, 60_000)).await; // exactly 1800 s later: same session

    let habits = db.get_recap(&march(), 0, MARCH).await.unwrap().habits;
    assert_eq!(habits.sessions, 2);
    assert_eq!(habits.typical_session_ms, 540_000);
    let longest = habits.longest_session.unwrap();
    assert_eq!((longest.ms, longest.started_at), (900_000, t));
}

#[tokio::test]
async fn hours_and_weekdays_use_the_offset_stored_on_the_event() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    // Sunday 2024-03-10 23:30 UTC.
    let instant = MARCH + 9 * DAY + 23 * 3600 + 1800;
    let mut east = event(ids[0], instant, 120_000);
    east.utc_offset_min = 120; // Monday 2024-03-11 01:30 local
    put(&db, east).await;
    let mut west = event(ids[0], instant + 3600, 60_000);
    west.utc_offset_min = -300; // Sunday 2024-03-10 19:30 local
    put(&db, west).await;

    let rhythm = db.get_recap(&march(), 0, MARCH).await.unwrap().rhythm;
    assert_eq!(rhythm.by_hour[1], 120_000);
    assert_eq!(rhythm.by_hour[19], 60_000);
    assert_eq!(rhythm.by_weekday[0], 120_000, "Monday comes first");
    assert_eq!(rhythm.by_weekday[6], 60_000, "Sunday comes last");
    assert_eq!(rhythm.heatmap[0][1], 120_000);
    assert_eq!(rhythm.heatmap[6][19], 60_000);
    let window = rhythm.peak_window.unwrap();
    assert_eq!((window.start, window.end), (0, 3), "centred on 01:00");
    assert_eq!(rhythm.peak_weekday, Some(0));
    let dates: Vec<_> = rhythm.daily.iter().map(|d| d.date.as_str()).collect();
    assert_eq!(dates, ["2024-03-10", "2024-03-11"]);
}

#[tokio::test]
async fn long_plays_are_split_over_the_hours_and_days_they_cover() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    // Sunday 2024-03-10 23:30, 90 minutes.
    let start = MARCH + 9 * DAY + 23 * 3600 + 1800;
    put(&db, event(ids[0], start, 90 * 60_000)).await;

    let rhythm = db.get_recap(&march(), 0, MARCH).await.unwrap().rhythm;
    assert_eq!(rhythm.heatmap[6][23], 30 * 60_000);
    assert_eq!(rhythm.heatmap[0][0], 60 * 60_000);
    assert_eq!(rhythm.by_hour.iter().sum::<i64>(), 90 * 60_000);
    let window = rhythm.peak_window.unwrap();
    assert_eq!((window.start, window.end), (23, 2), "crosses midnight");
    assert_eq!(
        rhythm.daily.len(),
        1,
        "a day owns the plays that start on it"
    );
}

#[tokio::test]
async fn the_peak_weekday_is_an_average_per_occurrence() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    put(&db, event(ids[0], day(-60), 60_000)).await;
    // March 2024 has five Fridays (day 0, 7, …) but four Mondays (day 3, 10, …).
    for friday in [0, 7, 14, 21, 28] {
        put(&db, event(ids[0], day(friday), 100_000)).await;
    }
    for monday in [3, 10, 17, 24] {
        put(&db, event(ids[0], day(monday), 120_000)).await;
    }
    let rhythm = db.get_recap(&march(), 0, MARCH).await.unwrap().rhythm;
    assert!(rhythm.by_weekday[4] > rhythm.by_weekday[0]);
    assert_eq!(rhythm.peak_weekday, Some(0));
}

#[tokio::test]
async fn album_share_needs_three_different_tracks_in_a_row() {
    let (db, ids) = db_with_tracks(&["A", "A", "A", "B"]).await;
    sql(
        &db,
        "INSERT INTO albums (id, title, album_artist) VALUES (1, 'One', 'A'), (2, 'Two', 'B')",
    )
    .await;
    sql(
        &db,
        "UPDATE tracks SET album_id = CASE WHEN id <= 3 THEN 1 ELSE 2 END",
    )
    .await;
    let order = [0, 1, 2, 3, 0, 1, 0, 3];
    for (i, n) in order.into_iter().enumerate() {
        put(&db, event(ids[n], day(2) + i as i64 * 300, 100_000)).await;
    }
    let habits = db.get_recap(&march(), 0, MARCH).await.unwrap().habits;
    // Only the first run has three different tracks; 1-2-1 repeats two.
    assert!((habits.album_share - 3.0 / 8.0).abs() < 1e-9);
}

#[tokio::test]
async fn a_single_skip_does_not_name_a_most_skipped_track() {
    let (db, ids) = db_with_tracks(&["A", "B"]).await;
    let mut skip = event(ids[0], day(2), 5_000);
    skip.end_reason = Some("skipped".into());
    put(&db, skip).await;
    // Skipped twice, but played through three times.
    for (i, reason) in ["skipped", "skipped", "completed", "completed", "completed"]
        .into_iter()
        .enumerate()
    {
        let mut play = event(ids[1], day(3) + i as i64 * 600, 50_000);
        play.end_reason = Some(reason.into());
        put(&db, play).await;
    }
    let habits = db.get_recap(&march(), 0, MARCH).await.unwrap().habits;
    assert!(habits.most_skipped_track.is_none());
}

#[tokio::test]
async fn the_oldest_history_stays_out_of_shuffle_and_dsp_shares() {
    let (db, ids) = db_with_tracks(&["A"]).await;
    let mut old = event(ids[0], day(1), 300_000);
    old.end_reason = Some("legacy".into());
    put(&db, old).await;
    let mut shuffled = event(ids[0], day(2), 100_000);
    shuffled.shuffle = true;
    put(&db, shuffled).await;

    let recap = db.get_recap(&march(), 0, MARCH).await.unwrap();
    assert!((recap.habits.shuffle_share - 1.0).abs() < 1e-9);
    assert_eq!(recap.audiophile.dsp.tracked_ms, 100_000);
}

#[tokio::test]
async fn an_artist_shows_the_cover_of_their_most_played_album() {
    let (db, ids) = db_with_tracks(&["A", "A", "A"]).await;
    sql(&db, "INSERT INTO albums (id, title, album_artist, cover_path) VALUES (1, 'One', 'A', '/z.jpg'), (2, 'Two', 'A', '/m.jpg'), (3, 'Bare', 'A', NULL)").await;
    sql(&db, "UPDATE tracks SET album_id = id").await;
    put(&db, event(ids[0], day(2), 60_000)).await;
    put(&db, event(ids[1], day(3), 100_000)).await;
    put(&db, event(ids[2], day(4), 200_000)).await;

    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    let artist = &tops.artists[0];
    assert_eq!((artist.plays, artist.listened_ms), (3, 360_000));
    assert_eq!(
        artist.album_id,
        Some(2),
        "the longest played one has no cover"
    );
    assert_eq!(artist.cover_path.as_deref(), Some("/m.jpg"));
}

#[tokio::test]
async fn songs_without_an_album_name_their_own_cover_and_not_the_shared_one() {
    let (db, ids) = db_with_tracks(&["A", "A", "B"]).await;
    sql(&db, "INSERT INTO albums (id, title, album_artist, cover_path) VALUES (1, 'Unknown Album', 'Various Artists', '/first-song.jpg'), (2, 'One', 'B', '/b.jpg')").await;
    sql(&db, "UPDATE tracks SET album_id = 1").await;
    put(&db, event(ids[0], day(2), 100_000)).await;
    put(&db, event(ids[1], day(3), 200_000)).await;
    put(&db, event(ids[2], day(4), 50_000)).await;

    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    let own = |n: usize| {
        Some(domain::playlist::TrackCoverRef {
            track_id: ids[n],
            modified_time: 1_700_000_001 + n as i64,
            file_size: 25_000_000,
        })
    };
    let covers = |items: &[storage::TopItemDto]| {
        let covers = items
            .iter()
            .map(|i| (i.own_cover.clone(), i.cover_path.clone()));
        covers.collect::<Vec<_>>()
    };
    assert_eq!(
        covers(&tops.tracks),
        [(own(1), None), (own(0), None), (own(2), None)]
    );
    // The most played song of each artist stands for them.
    assert_eq!(tops.artists[0].listened_ms, 300_000);
    assert_eq!(covers(&tops.artists), [(own(1), None), (own(2), None)]);
    assert_eq!(covers(&tops.albums), [(None, None)]);

    // An album with a cover comes before a song without an album, however little it was played.
    sql(&db, "UPDATE tracks SET album_id = 2 WHERE id = 1").await;
    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    assert_eq!(covers(&tops.artists)[0], (None, Some("/b.jpg".into())));
}

#[tokio::test]
async fn habits_cover_skips_completions_repeats_and_shuffle() {
    let (db, ids) = db_with_tracks(&["A", "B"]).await;
    let (t1, t2) = (ids[0], ids[1]);
    let at = |i: i64| day(5) + i * 600;
    put(&db, event(t1, at(0), 100_000)).await;
    let mut shuffled = event(t1, at(1), 100_000);
    shuffled.shuffle = true;
    put(&db, shuffled).await;
    for (i, reason, counted, shuffle) in [
        (2, "skipped", false, true),
        (3, "skipped", false, false),
        (4, "stopped", true, false),
    ] {
        let mut e = event(t2, at(i), 100_000);
        e.end_reason = Some(reason.into());
        e.counted = counted;
        e.shuffle = shuffle;
        put(&db, e).await;
    }
    let mut interrupted = event(t1, at(5), 100_000);
    interrupted.end_reason = Some("interrupted".into());
    put(&db, interrupted).await;
    // One more completed play of t2 on another day: skips of t2 stay the most skipped.
    put(&db, event(t2, day(8), 100_000)).await;

    let habits = db.get_recap(&march(), 0, MARCH).await.unwrap().habits;
    // Ended deliberately: 3 completed, 2 skipped, 1 stopped.
    assert!((habits.completion_rate - 3.0 / 6.0).abs() < 1e-9);
    assert!((habits.skip_rate - 2.0 / 6.0).abs() < 1e-9);
    let skipped = habits.most_skipped_track.unwrap();
    assert_eq!((skipped.track_id, skipped.skips), (t2, 2));
    let repeat = habits.on_repeat.unwrap();
    assert_eq!((repeat.track_id, repeat.plays), (t1, 3));
    assert_eq!(repeat.date, "2024-03-06");
    // Two of seven 100 s events were played with shuffle on.
    assert!((habits.shuffle_share - 2.0 / 7.0).abs() < 1e-9);
    assert_eq!(habits.first_play, Some(at(0)));
    assert_eq!(habits.last_play, Some(day(8)));
}

#[tokio::test]
async fn sound_section_reads_bpm_keys_and_decades() {
    let (db, ids) = db_with_tracks(&["A", "B"]).await;
    let (t1, t2) = (ids[0], ids[1]);
    sql(&db, "UPDATE tracks SET bpm = 128.0 WHERE id = 1").await;
    sql(&db, "INSERT INTO albums (id, title, album_artist, year) VALUES (1, 'Old', 'A', 1995), (2, 'New', 'B', 2021)").await;
    sql(&db, "UPDATE tracks SET album_id = id").await;
    for (track, bpm, camelot) in [(1, 120.0, "8B"), (2, 95.0, "8A")] {
        sqlx::query(
            "INSERT INTO track_chords (track_id, file_hash, analyzer_version, beat_grid_json, chords_json, created_at, bpm, camelot) VALUES (?1, 'h', 'v', '[]', '[]', 0, ?2, ?3)",
        )
        .bind(track)
        .bind(bpm)
        .bind(camelot)
        .execute(db.pool())
        .await
        .unwrap();
    }
    put(&db, event(t1, day(2), 100_000)).await;
    put(&db, event(t1, day(3), 100_000)).await;
    put(&db, event(t2, day(4), 100_000)).await;

    let sound = db.get_recap(&march(), 0, MARCH).await.unwrap().sound;
    let buckets: Vec<_> = sound
        .bpm_histogram
        .iter()
        .map(|b| (b.start, b.plays))
        .collect();
    assert_eq!(
        buckets,
        [(90, 1), (120, 2)],
        "the tag wins over the analysis cache"
    );
    assert_eq!(sound.median_bpm, Some(128.0));
    assert!((sound.bpm_coverage - 1.0).abs() < 1e-9);
    assert!((sound.key_coverage - 1.0).abs() < 1e-9);
    let keys: Vec<_> = sound
        .keys
        .iter()
        .map(|k| (k.key.as_str(), k.plays))
        .collect();
    assert_eq!(keys, [("8B", 2), ("8A", 1)]);
    let decades: Vec<_> = sound.decades.iter().map(|d| (d.decade, d.plays)).collect();
    assert_eq!(decades, [(1990, 2), (2020, 1)]);
    let years: Vec<_> = sound
        .release_years
        .iter()
        .map(|y| (y.year, y.plays))
        .collect();
    assert_eq!(years, [(1995, 2), (2021, 1)]);
    assert_eq!(sound.avg_track_ms, 240_000);
}

#[tokio::test]
async fn audiophile_section_measures_formats_hires_and_dsp() {
    let (db, ids) = db_with_tracks(&["A", "B", "C"]).await;
    sql(
        &db,
        "UPDATE tracks SET sample_rate = 96000, bit_depth = 24 WHERE id = 2",
    )
    .await;
    sql(&db, "UPDATE tracks SET format = 'MP3' WHERE id = 3").await;
    let mut processed = event(ids[0], day(1), 100_000);
    processed.tempo_ratio = Some(1.25);
    processed.pitch_semitones = Some(2.0);
    processed.eq_enabled = true;
    processed.stems_active = true;
    put(&db, processed).await;
    put(&db, event(ids[1], day(2), 100_000)).await;
    put(&db, event(ids[2], day(3), 100_000)).await;

    let audio = db.get_recap(&march(), 0, MARCH).await.unwrap().audiophile;
    let formats: Vec<_> = audio
        .by_format
        .iter()
        .map(|f| (f.label.as_str(), f.ms))
        .collect();
    assert_eq!(formats, [("FLAC", 200_000), ("MP3", 100_000)]);
    let rates: Vec<_> = audio
        .sample_rates
        .iter()
        .map(|f| (f.label.as_str(), f.ms))
        .collect();
    assert_eq!(rates, [("44100", 200_000), ("96000", 100_000)]);
    assert!((audio.hires_share - 1.0 / 3.0).abs() < 1e-9);
    assert_eq!(
        (
            audio.dsp.tempo_ms,
            audio.dsp.pitch_ms,
            audio.dsp.eq_ms,
            audio.dsp.stems_ms
        ),
        (100_000, 100_000, 100_000, 100_000)
    );
}

#[tokio::test]
async fn library_milestones_and_years() {
    let (db, ids) = db_with_tracks(&["A", "B", "C"]).await;
    db.toggle_favorite(ids[0]).await.unwrap();
    db.set_track_rating(ids[1], 4).await.unwrap();
    sql(&db, "UPDATE tracks SET added_at = 1709251200 WHERE id = 1").await;
    sql(&db, "UPDATE tracks SET added_at = 1709251300 WHERE id = 2").await;
    sql(&db, "UPDATE tracks SET added_at = 1704067200 WHERE id = 3").await;
    sql(
        &db,
        &format!(
            "UPDATE tracks SET play_count = 5, last_played_at = {} WHERE id = 3",
            MARCH - 100 * DAY
        ),
    )
    .await;

    // 100 counted plays: the last one is the 100th lifetime play.
    for i in 0..100 {
        put(&db, event(ids[0], day(1) + i * 60, 1_000)).await;
    }
    put(&db, event(ids[1], day(-300), 1_000)).await; // an older year; also shifts the numbering

    let recap = db.get_recap(&march(), 0, MARCH + 20 * DAY).await.unwrap();
    let lib = &recap.library;
    assert_eq!(lib.total_tracks, 3);
    assert_eq!(
        lib.never_played, 0,
        "plays above bump every counter but track 3's"
    );
    assert_eq!(lib.favorites, 1);
    assert_eq!(lib.rated, 1);
    let months: Vec<_> = lib
        .growth
        .iter()
        .map(|m| (m.month.as_str(), m.count))
        .collect();
    assert_eq!(
        months,
        [("2024-01", 1), ("2024-02", 0), ("2024-03", 2)],
        "a month without additions is a zero, not a gap"
    );
    let gems: Vec<_> = lib.forgotten_gems.iter().map(|t| t.id).collect();
    assert_eq!(gems, [ids[2]]);

    // The older event is play #1, so the 100th is the 99th March play.
    let milestone = &recap.milestones[0];
    assert_eq!(recap.milestones.len(), 1);
    assert_eq!(milestone.milestone, 100);
    assert_eq!(milestone.track_id, ids[0]);
    assert_eq!(milestone.reached_at, day(1) + 98 * 60);
    assert_eq!(recap.available_years, vec![2024, 2023]);

    let february = resolve(
        RecapRange::Month {
            year: 2024,
            month: 2,
        },
        MARCH,
        0,
    )
    .unwrap();
    assert!(
        db.get_recap(&february, 0, MARCH)
            .await
            .unwrap()
            .milestones
            .is_empty()
    );
}

#[tokio::test]
async fn track_listening_stats_summarise_one_track() {
    let (db, ids) = db_with_tracks(&["A", "B"]).await;
    let now = day(20);
    put(&db, event(ids[0], day(2), 100_000)).await; // March, completed
    let mut skipped = event(ids[0], day(2) + 3600, 20_000);
    skipped.end_reason = Some("skipped".into());
    skipped.counted = false;
    put(&db, skipped).await;
    put(&db, event(ids[0], day(-10), 300_000)).await; // February, the best day
    put(&db, event(ids[1], day(3), 100_000)).await; // another track

    let stats = db.get_track_listening_stats(ids[0], now, 0).await.unwrap();
    assert_eq!(stats.counted_plays, 2);
    assert_eq!(stats.skips, 1);
    assert!((stats.completion_rate - 2.0 / 3.0).abs() < 1e-9);
    assert!((stats.skip_rate - 1.0 / 3.0).abs() < 1e-9);
    assert_eq!(stats.listened_ms, 420_000);
    assert_eq!(
        (stats.first_played_at, stats.last_played_at),
        (Some(day(-10)), Some(day(2)))
    );
    assert_eq!(stats.plays_per_month.len(), 12);
    assert_eq!(stats.plays_per_month[0].month, "2023-04");
    let last_two: Vec<_> = stats.plays_per_month[10..]
        .iter()
        .map(|m| (m.month.as_str(), m.count))
        .collect();
    assert_eq!(last_two, [("2024-02", 1), ("2024-03", 1)]);
    let best = stats.best_day.unwrap();
    assert_eq!((best.date.as_str(), best.ms), ("2024-02-20", 300_000));

    let none = db.get_track_listening_stats(999, now, 0).await.unwrap();
    assert_eq!((none.counted_plays, none.listened_ms), (0, 0));
    assert!(none.best_day.is_none() && none.first_played_at.is_none());
}

#[tokio::test]
async fn genres_group_case_insensitively_ignoring_special_chars_and_spaces() {
    let db = Database::new_in_memory().await.unwrap();
    let mut ids = Vec::new();
    let genres = ["J-Pop", "JPop", "J-POP", "J Pop", "Anime", "---"];
    for (idx, genre) in genres.iter().enumerate() {
        let mut t = track(idx as i64 + 1, "Artist");
        t.genre = Some((*genre).to_string());
        t.tag_version = Some(storage::CURRENT_TAG_VERSION);
        ids.push(db.upsert_track(&t).await.unwrap());
    }

    // Current period (March): J-Pop has the most time/plays, JPop, J-POP, and J Pop merge into it.
    put(&db, event(ids[0], day(1), 200_000)).await;
    put(&db, event(ids[0], day(2), 200_000)).await;
    put(&db, event(ids[1], day(3), 100_000)).await;
    put(&db, event(ids[2], day(4), 150_000)).await;
    put(&db, event(ids[3], day(5), 50_000)).await;
    put(&db, event(ids[4], day(6), 120_000)).await;
    put(&db, event(ids[5], day(7), 90_000)).await; // punctuation-only genre is ignored

    // Previous period (February): only J-POP was played, should match merged J-Pop rank = 1.
    put(&db, event(ids[2], day(-10), 100_000)).await;

    let recap = db.get_recap(&march(), 0, MARCH + 20 * DAY).await.unwrap();
    assert_eq!(recap.tops.genres.len(), 2);
    assert_eq!(recap.tops.genres[0].name, "J-Pop");
    assert_eq!(recap.tops.genres[0].plays, 5);
    assert_eq!(recap.tops.genres[0].listened_ms, 700_000);
    assert_eq!(recap.tops.genres[0].prev_rank, Some(1));
    assert_eq!(recap.tops.genres[1].name, "Anime");
    assert_eq!(recap.tops.genres[1].plays, 1);
}

/// After the artist reconcile, credit variants count as one artist and voice actors in
/// `X (cv: Y)` credits no longer appear as part of an artist name.
#[tokio::test]
async fn test_recap_groups_artists_by_canonical_credit() {
    let (db, ids) = db_with_tracks(&[
        "Shindou Chihiro (cv: Yanase Natsumi)",
        "Chihiro Shindou (cv: Natsumi Yanase)",
        "Tenmon & Eiichirou Yanagi",
        "TENMON & Eiichiro Yanagi",
        "TENMON & Eiichiro Yanagi",
    ])
    .await;
    db.reconcile_library().await.unwrap();
    for (i, id) in ids.iter().enumerate() {
        put(&db, event(*id, day(i as i64 + 1), 200_000)).await;
    }

    let recap = db.get_recap(&march(), 0, MARCH).await.unwrap();
    let names: Vec<(&str, i64)> = recap
        .tops
        .artists
        .iter()
        .map(|a| (a.name.as_str(), a.plays))
        .collect();
    assert_eq!(
        names,
        vec![("TENMON & Eiichiro Yanagi", 3), ("Chihiro Shindou", 2)]
    );
    assert_eq!(recap.totals.current.distinct_artists, 2);
    assert_eq!(recap.totals.current.new_artists, 2);
    assert_eq!(
        recap.totals.current.plays, 5,
        "credit joins must not inflate plays"
    );
}

/// One track per genre field, each played once for the given time.
async fn db_with_genre_plays(plays: &[(&str, i64)]) -> Database {
    let db = Database::new_in_memory().await.unwrap();
    for (idx, (genre, ms)) in plays.iter().enumerate() {
        let mut t = track(idx as i64 + 1, "Artist");
        t.genre = Some((*genre).to_string());
        t.tag_version = Some(storage::CURRENT_TAG_VERSION);
        let id = db.upsert_track(&t).await.unwrap();
        put(&db, event(id, day(idx as i64 % 20), *ms)).await;
    }
    db
}

#[tokio::test]
async fn multi_genre_tracks_split_time_and_merge_aliases() {
    let db = db_with_genre_plays(&[
        ("アニメ; J-Pop", 100_001),
        ("上半期; J-Pop", 40_000),
        ("Anime", 10_000),
        ("下半期", 99_000),
    ])
    .await;

    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    let rows: Vec<_> = tops
        .genres
        .iter()
        .map(|g| (g.name.as_str(), g.listened_ms, g.plays))
        .collect();
    // 100_001 splits into 50_001 + 50_000; the label-only track counts nowhere.
    assert_eq!(rows, [("J-Pop", 90_000, 2), ("Anime", 60_001, 2)]);
    assert_eq!(tops.genres_other_ms, 0);
}

#[tokio::test]
async fn genres_rank_by_time_and_report_the_time_below_the_top_list() {
    let names: Vec<String> = (1..=12).map(|n| format!("Genre {n:02}")).collect();
    let plays: Vec<_> = names
        .iter()
        .enumerate()
        .map(|(i, name)| (name.as_str(), (i as i64 + 1) * 10_000))
        .collect();
    let db = db_with_genre_plays(&plays).await;

    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    assert_eq!(tops.genres.len(), 10);
    assert_eq!(tops.genres[0].name, "Genre 12");
    assert_eq!(tops.genres[9].name, "Genre 03");
    assert_eq!(tops.genres_other_ms, 30_000);
}

#[tokio::test]
async fn keys_from_tags_and_the_key_tool_count_like_those_of_the_chord_analysis() {
    let (db, ids) = db_with_tracks(&["A", "B", "C", "D"]).await;
    sql(&db, "UPDATE tracks SET initial_key = 'A m' WHERE id = 1").await;
    sql(&db, "UPDATE tracks SET initial_key = '8A' WHERE id = 2").await;
    sql(
        &db,
        "UPDATE tracks SET initial_key = 'unknown' WHERE id = 3",
    )
    .await;
    sql(
        &db,
        "INSERT INTO track_chords (track_id, file_hash, analyzer_version, beat_grid_json, chords_json, created_at, camelot)
         VALUES (3, 'h', 'v', '[]', '[]', 0, '9B')",
    )
    .await;
    for (day_no, id) in (2..).zip(&ids) {
        put(&db, event(*id, day(day_no), 100_000)).await;
    }

    let sound = db.get_recap(&march(), 0, MARCH).await.unwrap().sound;
    let keys: Vec<_> = sound
        .keys
        .iter()
        .map(|k| (k.key.as_str(), k.plays))
        .collect();
    assert_eq!(keys, [("8A", 2), ("9B", 1)]);
    assert!((sound.key_coverage - 0.75).abs() < 1e-9);
}

/// New songs and milestones straight from their definitions, over the whole history.
async fn novelty_by_definition(
    db: &Database,
    range: &ResolvedRange,
) -> (i64, Vec<(i64, i64, i64)>) {
    let new_tracks = sqlx::query_scalar(
        "SELECT COUNT(*) FROM (
             SELECT MIN(started_at) AS first_at FROM play_events WHERE counted = 1
             GROUP BY track_id HAVING first_at >= ?1 AND first_at < ?2);",
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let milestones = sqlx::query_as(
        "WITH numbered AS (
             SELECT track_id, started_at, ROW_NUMBER() OVER (ORDER BY started_at, id) AS n
             FROM play_events WHERE counted = 1)
         SELECT n, track_id, started_at FROM numbered
         WHERE n IN (100, 500, 1000, 5000, 10000) AND started_at >= ?1 AND started_at < ?2
         ORDER BY n;",
    )
    .bind(range.from)
    .bind(range.to)
    .fetch_all(db.pool())
    .await
    .unwrap();
    (new_tracks, milestones)
}

#[tokio::test]
async fn novelty_and_milestones_match_their_definitions_on_a_long_history() {
    let (db, ids) = db_with_tracks(&["A"; 40]).await;
    let mut state = 7u64;
    let mut random = |below: u64| {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1);
        (state >> 33) % below
    };
    // Whole days, so that many plays share a second and their order decides.
    for _ in 0..1_300 {
        let mut play = event(
            ids[random(40) as usize],
            day(random(160) as i64 - 100),
            1_000,
        );
        play.counted = random(5) > 0;
        put(&db, play).await;
    }
    let now = MARCH + 80 * DAY;
    let year = |year| resolve(RecapRange::Year { year }, now, 0).unwrap();
    let all = resolve(RecapRange::AllTime, now, 0).unwrap();
    for range in [march(), year(2023), year(2024), all] {
        let recap = db.get_recap(&range, 0, now).await.unwrap();
        let milestones = recap
            .milestones
            .iter()
            .map(|m| (m.milestone, m.track_id, m.reached_at))
            .collect();
        assert_eq!(
            (recap.totals.current.new_tracks, milestones),
            novelty_by_definition(&db, &range).await,
            "{range:?}"
        );
    }
}

#[tokio::test]
async fn a_top_song_shows_its_own_picture_when_its_album_has_several() {
    let (db, ids) = db_with_tracks(&["A", "A", "A"]).await;
    sql(&db, "INSERT INTO albums (id, title, album_artist, cover_path) VALUES (1, 'Mixed', 'A', '/a.jpg')").await;
    sql(&db, "UPDATE tracks SET album_id = 1").await;
    sql(&db, "UPDATE tracks SET cover_hash = 'h' || id WHERE id < 3").await;
    for (n, id) in ids.iter().enumerate() {
        put(
            &db,
            event(*id, day(2 + n as i64), 300_000 - n as i64 * 100_000),
        )
        .await;
    }

    let tops = db.get_recap(&march(), 0, MARCH).await.unwrap().tops;
    let covers = |items: &[storage::TopItemDto]| {
        let covers = items.iter().map(|i| {
            (
                i.own_cover.as_ref().map(|own| own.track_id),
                i.cover_path.clone(),
            )
        });
        covers.collect::<Vec<_>>()
    };
    let album = (None, Some("/a.jpg".to_string()));
    assert_eq!(
        covers(&tops.tracks),
        [(Some(ids[0]), None), (Some(ids[1]), None), album.clone()]
    );
    assert_eq!(covers(&tops.artists), std::slice::from_ref(&album));
    assert_eq!(covers(&tops.albums), [album]);
}
