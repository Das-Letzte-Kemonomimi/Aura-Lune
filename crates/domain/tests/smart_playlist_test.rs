use domain::smart_playlist::{
    DateTest, KeyTest, MAX_LIMIT, MAX_RULES, MatchMode, NumberTest, SmartRule, SmartRules,
    SmartSort, SmartSortField, SmartTrack, TextTest,
};

const NOW: i64 = 1_800_000_000;
const DAY: i64 = 86_400;

fn track(id: i64) -> SmartTrack<'static> {
    SmartTrack {
        id,
        title: "Title",
        artist: "Artist",
        format: "FLAC",
        ..SmartTrack::default()
    }
}

fn all(rules: Vec<SmartRule>) -> SmartRules {
    SmartRules {
        rules,
        ..SmartRules::default()
    }
}

fn matches(rule: SmartRule, track: &SmartTrack<'_>) -> bool {
    rule.prepare()(track, NOW)
}

#[test]
fn number_rules_compare_play_count_rating_and_bit_depth() {
    let t = SmartTrack {
        play_count: 7,
        rating: 4,
        bit_depth: Some(24),
        ..track(1)
    };
    assert!(matches(SmartRule::PlayCount(NumberTest::Is(7.0)), &t));
    assert!(matches(SmartRule::PlayCount(NumberTest::AtLeast(7.0)), &t));
    assert!(!matches(SmartRule::PlayCount(NumberTest::AtMost(6.0)), &t));
    assert!(matches(SmartRule::Rating(NumberTest::AtLeast(4.0)), &t));
    assert!(matches(SmartRule::BitDepth(NumberTest::Is(24.0)), &t));
    // The ends of a range are included, in either order.
    assert!(matches(
        SmartRule::Rating(NumberTest::Between(4.0, 5.0)),
        &t
    ));
    assert!(matches(
        SmartRule::Rating(NumberTest::Between(5.0, 4.0)),
        &t
    ));
}

#[test]
fn tempo_is_compared_as_the_whole_number_the_library_shows() {
    let t = SmartTrack {
        bpm: Some(129.6),
        ..track(1)
    };
    assert!(matches(
        SmartRule::Bpm(NumberTest::Between(120.0, 130.0)),
        &t
    ));
    assert!(matches(SmartRule::Bpm(NumberTest::Is(130.0)), &t));
}

#[test]
fn a_missing_tempo_or_bit_depth_matches_no_number_rule() {
    let t = track(1);
    assert!(!matches(SmartRule::Bpm(NumberTest::AtMost(300.0)), &t));
    assert!(!matches(SmartRule::BitDepth(NumberTest::AtLeast(0.0)), &t));
}

#[test]
fn not_played_recently_includes_never_played() {
    let never = track(1);
    let last_week = SmartTrack {
        last_played_at: Some(NOW - 7 * DAY),
        ..track(2)
    };
    let last_year = SmartTrack {
        last_played_at: Some(NOW - 365 * DAY),
        ..track(3)
    };
    let stale = SmartRule::LastPlayed(DateTest::NotWithinDays(90));
    assert!(matches(stale.clone(), &never));
    assert!(!matches(stale.clone(), &last_week));
    assert!(matches(stale, &last_year));

    let recent = SmartRule::LastPlayed(DateTest::WithinDays(30));
    assert!(!matches(recent.clone(), &never));
    assert!(matches(recent, &last_week));
}

#[test]
fn date_added_uses_its_own_timestamp() {
    let new = SmartTrack {
        added_at: Some(NOW - DAY),
        ..track(1)
    };
    // 0 marks a row from before the library recorded the date.
    let unknown = SmartTrack {
        added_at: Some(0),
        ..track(2)
    };
    let rule = SmartRule::DateAdded(DateTest::WithinDays(7));
    assert!(matches(rule.clone(), &new));
    assert!(!matches(rule, &unknown));
}

#[test]
fn favorite_rule_matches_both_ways() {
    let favorite = SmartTrack {
        favorite: true,
        ..track(1)
    };
    assert!(matches(SmartRule::Favorite { value: true }, &favorite));
    assert!(!matches(SmartRule::Favorite { value: false }, &favorite));
    assert!(matches(SmartRule::Favorite { value: false }, &track(2)));
}

#[test]
fn key_rules_accept_camelot_codes_and_key_names() {
    let a_minor = SmartTrack {
        key: Some("Am"),
        ..track(1)
    };
    assert!(matches(SmartRule::Key(KeyTest::Is("8A".into())), &a_minor));
    assert!(!matches(
        SmartRule::Key(KeyTest::IsNot("A minor".into())),
        &a_minor
    ));
    assert!(matches(
        SmartRule::Key(KeyTest::CompatibleWith("C".into())),
        &a_minor
    ));
    assert!(!matches(
        SmartRule::Key(KeyTest::CompatibleWith("2B".into())),
        &a_minor
    ));
    // Without a key there is nothing to be compatible with, but it is certainly not 8A.
    assert!(!matches(
        SmartRule::Key(KeyTest::Is("8A".into())),
        &track(2)
    ));
    assert!(matches(
        SmartRule::Key(KeyTest::IsNot("8A".into())),
        &track(2)
    ));
}

#[test]
fn genre_rules_read_every_genre_of_a_track() {
    let t = SmartTrack {
        genre: Some("アニメ; J-Rock"),
        ..track(1)
    };
    // "Is" knows aliases and ignores case and punctuation.
    assert!(matches(SmartRule::Genre(TextTest::Is("anime".into())), &t));
    assert!(matches(SmartRule::Genre(TextTest::Is("j rock".into())), &t));
    assert!(!matches(SmartRule::Genre(TextTest::Is("Rock".into())), &t));
    assert!(matches(
        SmartRule::Genre(TextTest::Contains("rock".into())),
        &t
    ));
    assert!(!matches(
        SmartRule::Genre(TextTest::IsNot("Anime".into())),
        &t
    ));
    assert!(matches(
        SmartRule::Genre(TextTest::NotContains("jazz".into())),
        &t
    ));
}

#[test]
fn negated_genre_rules_match_a_track_without_genre() {
    let t = track(1);
    assert!(matches(
        SmartRule::Genre(TextTest::IsNot("Rock".into())),
        &t
    ));
    assert!(!matches(SmartRule::Genre(TextTest::Is("Rock".into())), &t));
}

#[test]
fn format_rules_ignore_case() {
    let t = track(1);
    assert!(matches(SmartRule::Format(TextTest::Is("flac".into())), &t));
    assert!(matches(
        SmartRule::Format(TextTest::Contains("LA".into())),
        &t
    ));
    assert!(!matches(
        SmartRule::Format(TextTest::IsNot("Flac".into())),
        &t
    ));
}

#[test]
fn all_needs_every_rule_and_any_needs_one() {
    let t = SmartTrack {
        rating: 5,
        play_count: 0,
        ..track(1)
    };
    let rules = vec![
        SmartRule::Rating(NumberTest::AtLeast(4.0)),
        SmartRule::PlayCount(NumberTest::AtLeast(1.0)),
    ];
    assert!(all(rules.clone()).select(&[t], NOW).is_empty());
    let any = SmartRules {
        match_mode: MatchMode::Any,
        ..all(rules)
    };
    assert_eq!(any.select(&[t], NOW), [t.id]);
}

#[test]
fn no_rules_means_every_track() {
    let any = SmartRules {
        match_mode: MatchMode::Any,
        ..SmartRules::default()
    };
    assert_eq!(any.select(&[track(1)], NOW), [1]);
    assert_eq!(any.select(&[track(1), track(2)], NOW), vec![1, 2]);
}

#[test]
fn select_sorts_then_limits_and_puts_missing_values_last() {
    let tracks = [
        SmartTrack {
            bpm: Some(100.0),
            ..track(1)
        },
        track(2),
        SmartTrack {
            bpm: Some(180.0),
            ..track(3)
        },
        SmartTrack {
            bpm: Some(140.0),
            ..track(4)
        },
    ];
    let mut rules = SmartRules {
        sort: Some(SmartSort {
            field: SmartSortField::Bpm,
            descending: true,
        }),
        ..SmartRules::default()
    };
    assert_eq!(rules.select(&tracks, NOW), vec![3, 4, 1, 2]);
    rules.sort = Some(SmartSort {
        field: SmartSortField::Bpm,
        descending: false,
    });
    assert_eq!(rules.select(&tracks, NOW), vec![1, 4, 3, 2]);
    rules.limit = Some(2);
    assert_eq!(rules.select(&tracks, NOW), vec![1, 4]);
}

#[test]
fn text_sort_ignores_case_and_ties_keep_library_order() {
    let tracks = [
        SmartTrack {
            title: "beta",
            ..track(1)
        },
        SmartTrack {
            title: "Alpha",
            ..track(2)
        },
        SmartTrack {
            title: "BETA",
            ..track(3)
        },
    ];
    let rules = SmartRules {
        sort: Some(SmartSort {
            field: SmartSortField::Title,
            descending: false,
        }),
        ..SmartRules::default()
    };
    assert_eq!(rules.select(&tracks, NOW), vec![2, 1, 3]);
}

#[test]
fn random_order_holds_for_a_day() {
    let tracks: Vec<_> = (1..=40).map(track).collect();
    let rules = SmartRules {
        sort: Some(SmartSort {
            field: SmartSortField::Random,
            descending: false,
        }),
        ..SmartRules::default()
    };
    let morning = NOW / DAY * DAY;
    let first = rules.select(&tracks, morning);
    assert_eq!(first, rules.select(&tracks, morning + DAY - 1));
    assert_ne!(first, rules.select(&tracks, morning + DAY));
    assert_ne!(first, (1..=40).collect::<Vec<_>>());
}

#[test]
fn rules_round_trip_through_the_stored_json() {
    let rules = SmartRules {
        match_mode: MatchMode::Any,
        rules: vec![
            SmartRule::PlayCount(NumberTest::AtLeast(3.0)),
            SmartRule::Bpm(NumberTest::Between(120.0, 130.0)),
            SmartRule::LastPlayed(DateTest::NotWithinDays(90)),
            SmartRule::Favorite { value: true },
            SmartRule::Key(KeyTest::CompatibleWith("8A".into())),
            SmartRule::Genre(TextTest::Contains("rock".into())),
        ],
        sort: Some(SmartSort {
            field: SmartSortField::DateAdded,
            descending: true,
        }),
        limit: Some(50),
    };
    let json = serde_json::to_string(&rules).unwrap();
    assert_eq!(serde_json::from_str::<SmartRules>(&json).unwrap(), rules);
}

#[test]
fn the_json_shape_the_editor_sends_is_accepted() {
    let rules: SmartRules = serde_json::from_str(
        r#"{
            "match_mode": "all",
            "rules": [
                {"field": "format", "op": "is", "value": "FLAC"},
                {"field": "rating", "op": "at_least", "value": 4},
                {"field": "last_played", "op": "not_within_days", "value": 90},
                {"field": "bpm", "op": "between", "value": [120, 130]},
                {"field": "favorite", "value": false}
            ]
        }"#,
    )
    .unwrap();
    assert_eq!(rules.rules.len(), 5);
    assert_eq!(rules.sort, None);
    assert_eq!(rules.limit, None);
    assert!(rules.validate().is_ok());
}

#[test]
fn validate_rejects_meaningless_rules() {
    let bad = [
        all(vec![SmartRule::Genre(TextTest::Is("  ".into()))]),
        all(vec![SmartRule::Key(KeyTest::Is("H#".into()))]),
        all(vec![SmartRule::Bpm(NumberTest::AtLeast(f64::NAN))]),
        all(vec![SmartRule::Favorite { value: true }; MAX_RULES + 1]),
        SmartRules {
            limit: Some(0),
            ..SmartRules::default()
        },
        SmartRules {
            limit: Some(MAX_LIMIT + 1),
            ..SmartRules::default()
        },
    ];
    for rules in bad {
        assert!(rules.validate().is_err(), "accepted {rules:?}");
    }
}
