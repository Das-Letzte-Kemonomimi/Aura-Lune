use domain::autoeq::{
    index_sources, is_safe_segment, parse_fixed_band_eq, parse_index_md, search_index, AutoEqForm,
    AutoEqIndexEntry, AutoEqQuery, MAX_PAGE_SIZE,
};

// Real upstream file: results/oratory1990/over-ear/Sennheiser HD 600/Sennheiser HD 600 FixedBandEQ.txt
const HD600: &str = "Preamp: -7.5 dB
Filter 1: ON PK Fc 31 Hz Gain 6.9 dB Q 1.41
Filter 2: ON PK Fc 62 Hz Gain 3.3 dB Q 1.41
Filter 3: ON PK Fc 125 Hz Gain -1.1 dB Q 1.41
Filter 4: ON PK Fc 250 Hz Gain -1.6 dB Q 1.41
Filter 5: ON PK Fc 500 Hz Gain 0.6 dB Q 1.41
Filter 6: ON PK Fc 1000 Hz Gain -0.8 dB Q 1.41
Filter 7: ON PK Fc 2000 Hz Gain 0.1 dB Q 1.41
Filter 8: ON PK Fc 4000 Hz Gain -1.0 dB Q 1.41
Filter 9: ON PK Fc 8000 Hz Gain 3.9 dB Q 1.41
Filter 10: ON PK Fc 16000 Hz Gain -6.5 dB Q 1.41
";

// Lines copied from the real results/INDEX.md, plus hostile ones.
const INDEX: &str = "# Index
This is a list of all equalization profiles.

- [1MORE Aero (ANC Off)](./HypetheSonics/GRAS%20RA0045%20in-ear/1MORE%20Aero%20(ANC%20Off)) by HypetheSonics on GRAS RA0045
- [1MORE ComfoBuds Mini](./DHRME/in-ear/1MORE%20ComfoBuds%20Mini) by DHRME
- [1MORE MK801](./crinacle/GRAS%2043AG-7%20over-ear/1MORE%20MK801) by crinacle on GRAS 43AG-7
- [1MORE Quad Driver](./HypetheSonics/Bruel%20&%20Kjaer%205128%20in-ear/1MORE%20Quad%20Driver) by HypetheSonics on Bruel & Kjaer 5128
- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990
- [Sennheiser HD 600](./crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600) by crinacle on GRAS 43AG-7
- [Moondrop Aria](./crinacle/711%20in-ear/Moondrop%20Aria) by crinacle on 711
- [Some Earbud](./Rtings/HMS%20II.3%20earbud/Some%20Earbud) by Rtings on HMS II.3
- [Too deep](./a/b/c/d) by nobody
- [Dots](./oratory1990/over-ear/..) by hacker
- [Escaped slash](./oratory1990/over-ear/a%2Fb) by hacker
- [Bad escape](./oratory1990/over-ear/a%zz) by hacker
- [Unknown form](./oratory1990/headset/Thing) by oratory1990
";

fn entry(name: &str, source: &str, form: AutoEqForm) -> AutoEqIndexEntry {
    AutoEqIndexEntry {
        name: name.into(),
        source: source.into(),
        rig: String::new(),
        form,
    }
}

#[test]
fn parses_the_real_sennheiser_hd_600_profile() {
    let profile = parse_fixed_band_eq(HD600).unwrap();
    assert_eq!(profile.preamp_db, -7.5);
    assert_eq!(
        profile.bands,
        [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1.0, 3.9, -6.5]
    );
}

#[test]
fn rejects_profiles_that_do_not_match_the_ten_bands() {
    let cases = [
        HD600.replace("Preamp: -7.5 dB\n", ""),
        HD600.lines().take(9).collect::<Vec<_>>().join("\n"),
        HD600.replace("Fc 62 Hz", "Fc 63 Hz"),
        HD600.replace("ON PK Fc 31", "ON LSC Fc 31"),
        HD600.replace("Q 1.41", "Q 4.00"),
        HD600.replace("Gain 6.9 dB", "Gain nan dB"),
        HD600.replace("Preamp: -7.5 dB", "Preamp: loud dB"),
        String::new(),
    ];
    for text in cases {
        assert!(parse_fixed_band_eq(&text).is_err(), "accepted: {text:?}");
    }
}

#[test]
fn rejects_an_eleventh_filter() {
    let text = format!("{HD600}Filter 11: ON PK Fc 20000 Hz Gain 1.0 dB Q 1.41\n");
    assert!(parse_fixed_band_eq(&text).is_err());
}

#[test]
fn clamps_gains_to_the_engine_range_and_caps_the_preamp_at_zero() {
    let wild = HD600
        .replace("Gain 6.9 dB", "Gain 30.0 dB")
        .replace("Gain 3.3 dB", "Gain -40.0 dB")
        .replace("Preamp: -7.5 dB", "Preamp: 3.0 dB");
    let profile = parse_fixed_band_eq(&wild).unwrap();
    assert_eq!(profile.bands[0], 12.0);
    assert_eq!(profile.bands[1], -24.0);
    assert_eq!(profile.preamp_db, 0.0);
}

#[test]
fn parses_index_entries_with_rig_form_and_escapes() {
    let entries = parse_index_md(INDEX);
    assert_eq!(entries.len(), 8);

    assert_eq!(entries[0].name, "1MORE Aero (ANC Off)");
    assert_eq!(entries[0].source, "HypetheSonics");
    assert_eq!(entries[0].rig, "GRAS RA0045");
    assert_eq!(entries[0].form, AutoEqForm::InEar);

    assert_eq!(entries[1].rig, "");
    assert_eq!(entries[2].form, AutoEqForm::OverEar);
    assert_eq!(entries[3].rig, "Bruel & Kjaer 5128");
    assert_eq!(entries[7].form, AutoEqForm::Earbud);
    assert_eq!(entries[7].rig, "HMS II.3");
}

#[test]
fn skips_hostile_and_malformed_index_lines() {
    let names: Vec<String> = parse_index_md(INDEX).into_iter().map(|e| e.name).collect();
    for bad in [
        "Too deep",
        "Dots",
        "Escaped slash",
        "Bad escape",
        "Unknown form",
    ] {
        assert!(!names.iter().any(|n| n == bad), "{bad} was accepted");
    }
}

#[test]
fn builds_the_profile_path_from_validated_parts() {
    let entries = parse_index_md(INDEX);
    assert_eq!(
        entries[2].profile_path_segments(),
        [
            "crinacle",
            "GRAS 43AG-7 over-ear",
            "1MORE MK801",
            "1MORE MK801 FixedBandEQ.txt"
        ]
    );
    assert_eq!(entries[1].directory(), "in-ear");
}

#[test]
fn only_safe_path_segments_are_accepted() {
    assert!(is_safe_segment("Sennheiser HD 600"));
    assert!(is_safe_segment("Bruel & Kjaer 5128"));
    for bad in ["", ".", "..", "a/b", "a\\b", "bad\u{0}name", "tab\there"] {
        assert!(!is_safe_segment(bad), "accepted {bad:?}");
    }
    assert!(!is_safe_segment(&"x".repeat(201)));
    assert!(is_safe_segment(&"x".repeat(200)));
}

#[test]
fn an_unsafe_entry_is_not_valid() {
    let mut bad = entry("ok", "src", AutoEqForm::OverEar);
    assert!(bad.is_valid());
    bad.name = "../etc".into();
    assert!(!bad.is_valid());
    bad.name = "ok".into();
    bad.rig = "a/b".into();
    assert!(!bad.is_valid());
}

#[test]
fn form_names_round_trip() {
    for form in AutoEqForm::ALL {
        assert_eq!(AutoEqForm::from_name(form.as_str()), Some(form));
    }
    assert_eq!(AutoEqForm::from_name("headset"), None);
    assert_eq!(
        serde_json::to_value(AutoEqForm::OverEar).unwrap(),
        "over-ear"
    );
}

fn sample_index() -> Vec<AutoEqIndexEntry> {
    vec![
        entry("Beyerdynamic DT 770", "oratory1990", AutoEqForm::OverEar),
        entry("Sennheiser HD 600", "oratory1990", AutoEqForm::OverEar),
        entry("Sennheiser HD 650", "crinacle", AutoEqForm::OverEar),
        entry("Moondrop Aria", "crinacle", AutoEqForm::InEar),
        entry("Pro Sennheiser Clone", "Rtings", AutoEqForm::OverEar),
        entry("Koss Porta Pro", "Rtings", AutoEqForm::Earbud),
    ]
}

#[test]
fn search_without_filters_returns_everything_in_order() {
    let page = search_index(&sample_index(), &AutoEqQuery::default(), 0, 50);
    assert_eq!(page.total, 6);
    assert_eq!(page.items[0].name, "Beyerdynamic DT 770");
}

#[test]
fn search_requires_every_word_in_name_or_source_ignoring_case() {
    let index = sample_index();
    let query = |text: &str| AutoEqQuery {
        text: text.into(),
        ..AutoEqQuery::default()
    };
    let names = |q: &str| -> Vec<String> {
        search_index(&index, &query(q), 0, 50)
            .items
            .into_iter()
            .map(|e| e.name)
            .collect()
    };
    assert_eq!(names("hd 6"), ["Sennheiser HD 600", "Sennheiser HD 650"]);
    assert_eq!(names("MOONDROP crinacle"), ["Moondrop Aria"]);
    assert!(names("moondrop oratory").is_empty());
}

#[test]
fn search_lists_names_that_start_with_the_text_first() {
    let query = AutoEqQuery {
        text: "sennheiser".into(),
        ..AutoEqQuery::default()
    };
    let names: Vec<String> = search_index(&sample_index(), &query, 0, 50)
        .items
        .into_iter()
        .map(|e| e.name)
        .collect();
    assert_eq!(
        names,
        [
            "Sennheiser HD 600",
            "Sennheiser HD 650",
            "Pro Sennheiser Clone"
        ]
    );
}

#[test]
fn search_filters_by_form_and_source() {
    let index = sample_index();
    let by_form = AutoEqQuery {
        form: Some(AutoEqForm::InEar),
        ..AutoEqQuery::default()
    };
    assert_eq!(search_index(&index, &by_form, 0, 50).total, 1);

    let by_source = AutoEqQuery {
        source: Some("Rtings".into()),
        ..AutoEqQuery::default()
    };
    assert_eq!(search_index(&index, &by_source, 0, 50).total, 2);
}

#[test]
fn search_pages_and_caps_the_page_size() {
    let index = sample_index();
    let page = search_index(&index, &AutoEqQuery::default(), 4, 10);
    assert_eq!(page.total, 6);
    assert_eq!(page.items.len(), 2);

    let many: Vec<AutoEqIndexEntry> = (0..MAX_PAGE_SIZE + 50)
        .map(|i| entry(&format!("Model {i}"), "s", AutoEqForm::InEar))
        .collect();
    let capped = search_index(&many, &AutoEqQuery::default(), 0, 10_000);
    assert_eq!(capped.total, MAX_PAGE_SIZE + 50);
    assert_eq!(capped.items.len(), MAX_PAGE_SIZE);
}

#[test]
fn sources_are_listed_by_entry_count_then_name() {
    let index = vec![
        entry("a", "crinacle", AutoEqForm::OverEar),
        entry("b", "oratory1990", AutoEqForm::OverEar),
        entry("c", "oratory1990", AutoEqForm::InEar),
        entry("d", "oratory1990", AutoEqForm::InEar),
        entry("e", "Rtings", AutoEqForm::InEar),
    ];
    assert_eq!(index_sources(&index), ["oratory1990", "Rtings", "crinacle"]);
}
