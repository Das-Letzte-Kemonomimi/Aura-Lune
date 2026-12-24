use domain::artist_credit::{
    Credit, CreditRole, artist_match_key, parse_artist_credits, pick_display_name,
    primary_artist_name,
};

fn credits(raw: &str) -> Vec<(String, CreditRole)> {
    parse_artist_credits(raw)
        .into_iter()
        .map(|Credit { name, role }| (name, role))
        .collect()
}

fn c(name: &str, role: CreditRole) -> (String, CreditRole) {
    (name.to_string(), role)
}

use CreditRole::{Featured, Primary, Voice};

#[test]
fn test_cv_parenthesis_splits_character_and_voice_actor() {
    assert_eq!(
        credits("Mizuki Hayama (cv: Mai Goto)"),
        vec![c("Mizuki Hayama", Primary), c("Mai Goto", Voice)]
    );
    assert_eq!(
        credits("Yuko Amamiya (CV.Yumiko Nakajima)"),
        vec![c("Yuko Amamiya", Primary), c("Yumiko Nakajima", Voice)]
    );
    assert_eq!(
        credits("Yuko Amamiya [cv: Yumiko Nakajima]"),
        vec![c("Yuko Amamiya", Primary), c("Yumiko Nakajima", Voice)]
    );
}

#[test]
fn test_cv_quoted_and_full_width_forms() {
    assert_eq!(
        credits("Yuko Amamiya \"cv. Yumiko Nakajima\""),
        vec![c("Yuko Amamiya", Primary), c("Yumiko Nakajima", Voice)]
    );
    assert_eq!(
        credits("Yuko Amamiya “cv. Yumiko Nakajima”"),
        vec![c("Yuko Amamiya", Primary), c("Yumiko Nakajima", Voice)]
    );
    assert_eq!(
        credits("雨宮優子（CV：中島裕美子）"),
        vec![c("雨宮優子", Primary), c("中島裕美子", Voice)]
    );
}

#[test]
fn test_paired_characters_and_voices_split_into_pairs() {
    assert_eq!(
        credits("Miyako & Kei & Chihiro \"cv. Hiroko T. & Junko O. & Natsumi Y.\""),
        vec![
            c("Miyako", Primary),
            c("Kei", Primary),
            c("Chihiro", Primary),
            c("Hiroko T.", Voice),
            c("Junko O.", Voice),
            c("Natsumi Y.", Voice),
        ]
    );
}

#[test]
fn test_ampersand_act_is_not_split() {
    assert_eq!(
        credits("TENMON & Eiichiro Yanagi"),
        vec![c("TENMON & Eiichiro Yanagi", Primary)]
    );
    assert_eq!(
        credits("Simon & Garfunkel"),
        vec![c("Simon & Garfunkel", Primary)]
    );
}

#[test]
fn test_featured_forms() {
    assert_eq!(
        credits("A feat. B"),
        vec![c("A", Primary), c("B", Featured)]
    );
    assert_eq!(
        credits("A (feat. B & C)"),
        vec![c("A", Primary), c("B & C", Featured)]
    );
    assert_eq!(credits("A ft. B"), vec![c("A", Primary), c("B", Featured)]);
    assert_eq!(
        credits("A featuring B"),
        vec![c("A", Primary), c("B", Featured)]
    );
    assert_eq!(credits("A × B"), vec![c("A", Primary), c("B", Featured)]);
}

#[test]
fn test_separators_split_independent_credits() {
    assert_eq!(credits("A; B"), vec![c("A", Primary), c("B", Primary)]);
    assert_eq!(credits("A / B"), vec![c("A", Primary), c("B", Primary)]);
    assert_eq!(credits("A／B"), vec![c("A", Primary), c("B", Primary)]);
    assert_eq!(credits("A、B"), vec![c("A", Primary), c("B", Primary)]);
    assert_eq!(credits("AC/DC"), vec![c("AC/DC", Primary)]);
}

#[test]
fn test_empty_and_duplicate_credits_are_dropped() {
    assert!(parse_artist_credits("").is_empty());
    assert!(parse_artist_credits("   ").is_empty());
    assert_eq!(credits("A; a; ; A"), vec![c("A", Primary)]);
}

#[test]
fn test_brackets_that_are_not_credits_stay_in_the_name() {
    assert_eq!(
        credits("Orchestra (Live) feat. B"),
        vec![c("Orchestra (Live)", Primary), c("B", Featured)]
    );
}

#[test]
fn test_primary_artist_name() {
    assert_eq!(
        primary_artist_name("Mizuki Hayama (cv: Mai Goto)"),
        "Mizuki Hayama"
    );
    assert_eq!(primary_artist_name("YOASOBI"), "YOASOBI");
}

#[test]
fn test_match_key_unifies_real_library_variants() {
    assert_eq!(
        artist_match_key("Tenmon & Eiichirou Yanagi"),
        artist_match_key("TENMON & Eiichiro Yanagi")
    );
    assert_eq!(
        artist_match_key("Shindou Chihiro"),
        artist_match_key("Chihiro Shindou")
    );
    assert_eq!(
        artist_match_key("Yanase Natsumi"),
        artist_match_key("Natsumi Yanase")
    );
    assert_eq!(artist_match_key("Eiichirō"), artist_match_key("Eiichiro"));
    assert_eq!(artist_match_key("Yūko"), artist_match_key("Yuuko"));
    assert_eq!(artist_match_key("Shindou"), "shindo");
    assert_eq!(
        artist_match_key("TENMON & Eiichiro Yanagi"),
        "eiichiro tenmon yanagi"
    );
}

#[test]
fn test_match_key_collision_guards() {
    assert_eq!(artist_match_key("Louis"), "louis");
    assert_ne!(artist_match_key("Louis"), artist_match_key("Lois"));
    assert_ne!(artist_match_key("ELISA"), artist_match_key("ELIZA"));
    assert_eq!(artist_match_key("ヨルシカ"), "ヨルシカ");
}

#[test]
fn test_pick_display_name_prefers_frequency_then_uppercase_then_order() {
    let variants = [
        ("Tenmon & Eiichirou Yanagi", 1),
        ("TENMON & Eiichiro Yanagi", 3),
    ];
    assert_eq!(
        pick_display_name(variants.into_iter()),
        "TENMON & Eiichiro Yanagi"
    );
    let tie = [("Tenmon", 2), ("TENMON", 2)];
    assert_eq!(pick_display_name(tie.into_iter()), "TENMON");
    let same_case = [("Beta", 1), ("Alfa", 1)];
    assert_eq!(pick_display_name(same_case.into_iter()), "Alfa");
    let summed = [("a", 1), ("B", 1), ("a", 1)];
    assert_eq!(pick_display_name(summed.into_iter()), "a");
    assert_eq!(pick_display_name(std::iter::empty()), "");
}

#[test]
fn test_match_key_keeps_japanese_voicing_marks() {
    assert_eq!(artist_match_key("ミドリーズ"), "ミドリーズ");
    assert_ne!(artist_match_key("バンド"), artist_match_key("ハント"));
    // Half-width kana spell the mark as a character of its own.
    assert_eq!(artist_match_key("ﾐﾄﾞﾘｰｽﾞ"), artist_match_key("ミドリーズ"));
}

#[test]
fn test_match_key_ignores_spaces_in_japanese_names() {
    assert_eq!(artist_match_key("岡部 啓一"), artist_match_key("岡部啓一"));
    assert_eq!(artist_match_key("岡部　啓一"), artist_match_key("岡部啓一"));
    // Two people stay two parts, in any order.
    assert_eq!(
        artist_match_key("岡部 啓一・帆足圭吾"),
        artist_match_key("帆足圭吾・岡部啓一")
    );
    assert_ne!(
        artist_match_key("岡部啓一・帆足圭吾"),
        artist_match_key("岡部啓一帆足圭吾")
    );
}

#[test]
fn test_match_key_folds_long_vowels_only_in_romaji_words() {
    assert_eq!(artist_match_key("Oliver Good"), "good oliver");
    assert_eq!(artist_match_key("Soul"), "soul");
    assert_eq!(artist_match_key("Doors"), "doors");
    assert_eq!(artist_match_key("Yuukyuu"), "yukyu");
    assert_eq!(artist_match_key("Kyoushirou"), "kyoshiro");
}

#[test]
fn test_match_key_of_symbol_names() {
    assert_eq!(artist_match_key("!!!"), "!!!");
    assert_ne!(artist_match_key("!!!"), artist_match_key("+/-"));
    assert_eq!(artist_match_key("  "), "");
    assert_eq!(credits("!!!"), vec![c("!!!", Primary)]);
}

#[test]
fn test_featured_marker_without_a_space() {
    assert_eq!(
        credits("arai tasuku feat.momocashew from Mili"),
        vec![
            c("arai tasuku", Primary),
            c("momocashew from Mili", Featured)
        ]
    );
    assert_eq!(credits("A ft.B"), vec![c("A", Primary), c("B", Featured)]);
    assert_eq!(
        credits("A (feat.B)"),
        vec![c("A", Primary), c("B", Featured)]
    );
}
