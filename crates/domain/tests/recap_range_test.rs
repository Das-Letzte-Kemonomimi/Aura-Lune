use domain::recap_range::{RecapRange, local_date, resolve};

const DAY: i64 = 86_400;

// 2024-03-15 12:00:00 UTC
const NOW: i64 = 1_710_504_000;

#[test]
fn rolling_ranges_are_whole_local_days_and_compare_the_same_span() {
    let r = resolve(RecapRange::Last7Days, NOW, 0).unwrap();
    assert_eq!(r.to, NOW + 1);
    assert_eq!(local_date(r.from, 0), (2024, 3, 9), "today is the 7th day");
    assert_eq!((r.from % DAY, r.prev_from % DAY), (0, 0));
    assert_eq!(r.from - r.prev_from, 7 * DAY);
    assert_eq!(r.to - r.from, r.prev_to - r.prev_from);
    let east = resolve(RecapRange::Last7Days, NOW, 120).unwrap();
    assert_eq!(east.from, r.from - 2 * 3600);
    assert_eq!(r.days, Some(7));
    assert!(r.has_previous());
    assert_eq!(
        resolve(RecapRange::Last90Days, NOW, 0).unwrap().days,
        Some(90)
    );
}

#[test]
fn month_boundaries_are_local_midnights() {
    let r = resolve(
        RecapRange::Month {
            year: 2024,
            month: 3,
        },
        NOW + 30 * DAY,
        0,
    )
    .unwrap();
    assert_eq!(r.from, 1_709_251_200); // 2024-03-01T00:00Z
    assert_eq!(r.to, 1_711_929_600); // 2024-04-01T00:00Z
    assert_eq!(r.days, Some(31));
    // The previous period is February (leap year: 29 days).
    assert_eq!(r.prev_to, r.from);
    assert_eq!((r.prev_to - r.prev_from) / DAY, 29);
}

#[test]
fn a_period_in_progress_ends_now_and_compares_the_same_elapsed_span() {
    let month = |month| RecapRange::Month { year: 2024, month };
    let march = resolve(month(3), NOW, 0).unwrap();
    assert_eq!((march.to, march.days), (NOW + 1, Some(15)));
    assert_eq!(march.prev_from, 1_706_745_600); // 2024-02-01T00:00Z
    assert_eq!(march.prev_to - march.prev_from, march.to - march.from);

    // On March 31st the elapsed span is longer than February: it stops at the end of February.
    let late = resolve(month(3), NOW + 16 * DAY, 0).unwrap();
    assert_eq!(late.prev_to, late.from);

    let year = resolve(RecapRange::Year { year: 2024 }, NOW, 0).unwrap();
    assert_eq!(year.days, Some(75));
    assert_eq!(local_date(year.prev_to, 0), (2023, 3, 16));

    let future = resolve(month(5), NOW, 0).unwrap();
    assert_eq!((future.to, future.days), (future.from, Some(0)));
    assert!(!future.has_previous());
}

#[test]
fn december_rolls_into_the_next_year_and_january_into_the_previous() {
    let dec = resolve(
        RecapRange::Month {
            year: 2023,
            month: 12,
        },
        NOW,
        0,
    )
    .unwrap();
    assert_eq!(dec.to, 1_704_067_200); // 2024-01-01T00:00Z
    assert_eq!(dec.days, Some(31));
    let jan = resolve(
        RecapRange::Month {
            year: 2024,
            month: 1,
        },
        NOW,
        0,
    )
    .unwrap();
    assert_eq!(jan.prev_from, dec.from);
    assert_eq!(jan.prev_to, dec.to);
}

#[test]
fn year_ranges_handle_leap_years() {
    let y = resolve(RecapRange::Year { year: 2024 }, NOW + 366 * DAY, 0).unwrap();
    assert_eq!(y.days, Some(366));
    assert_eq!(y.from, 1_704_067_200);
    assert_eq!(y.prev_to, y.from);
    let prev = resolve(RecapRange::Year { year: 2023 }, NOW, 0).unwrap();
    assert_eq!(prev.days, Some(365));
}

#[test]
fn offsets_shift_calendar_boundaries_in_both_directions() {
    // UTC-5: local midnight happens 5 hours after UTC midnight.
    let west = resolve(
        RecapRange::Month {
            year: 2024,
            month: 3,
        },
        NOW,
        -300,
    )
    .unwrap();
    assert_eq!(west.from, 1_709_251_200 + 5 * 3600);
    // UTC+2: local midnight happens 2 hours before UTC midnight.
    let east = resolve(RecapRange::Year { year: 2024 }, NOW, 120).unwrap();
    assert_eq!(east.from, 1_704_067_200 - 2 * 3600);
}

#[test]
fn all_time_has_no_previous_period_or_length() {
    let r = resolve(RecapRange::AllTime, NOW, 0).unwrap();
    assert_eq!((r.from, r.to), (0, NOW + 1));
    assert!(!r.has_previous());
    assert_eq!(r.days, None);
}

#[test]
fn invalid_month_is_rejected() {
    let month = |month| RecapRange::Month { year: 2024, month };
    assert!(resolve(month(0), NOW, 0).is_err());
    assert!(resolve(month(13), NOW, 0).is_err());
}

#[test]
fn local_date_uses_the_offset_and_handles_leap_day() {
    assert_eq!(local_date(NOW, 0), (2024, 3, 15));
    // 2024-02-29T23:30Z is already March 1st at UTC+1.
    let t = 1_709_249_400;
    assert_eq!(local_date(t, 0), (2024, 2, 29));
    assert_eq!(local_date(t, 60), (2024, 3, 1));
    assert_eq!(local_date(0, -60), (1969, 12, 31));
}

#[test]
fn range_serializes_as_a_tagged_object() {
    let json = serde_json::to_string(&RecapRange::Month {
        year: 2024,
        month: 3,
    })
    .unwrap();
    assert_eq!(json, r#"{"kind":"month","year":2024,"month":3}"#);
    let parsed: RecapRange = serde_json::from_str(r#"{"kind":"last_30_days"}"#).unwrap();
    assert_eq!(parsed, RecapRange::Last30Days);
}
