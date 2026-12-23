use super::split_reading;

/// "食(た)べ"
fn shown(text: &str, reading: &str) -> String {
    split_reading(text, reading)
        .into_iter()
        .map(|part| match part.reading {
            Some(reading) => format!("{}({reading})", part.text),
            None => part.text,
        })
        .collect()
}

#[test]
fn readings_stand_over_the_kanji_only() {
    assert_eq!(shown("食べ", "たべ"), "食(た)べ");
    assert_eq!(shown("お金", "おかね"), "お金(かね)");
    assert_eq!(shown("思い出", "おもいで"), "思(おも)い出(で)");
    assert_eq!(shown("繰り返し", "くりかえし"), "繰(く)り返(かえ)し");
    assert_eq!(shown("時々", "ときどき"), "時々(ときどき)");
    assert_eq!(shown("消しゴム", "けしごむ"), "消(け)しゴム");
}

#[test]
fn a_kana_that_also_ends_the_kanji_reading_is_not_taken_too_early() {
    // The first い belongs to 可愛 (かわい), the second is written out.
    assert_eq!(shown("可愛い", "かわいい"), "可愛(かわい)い");
}

#[test]
fn a_reading_that_does_not_fit_covers_the_whole_word() {
    assert_eq!(shown("３つ目", "みっつめ"), "３つ目(みっつめ)");
}
