use domain::release_year::release_year;

fn recorded(text: &str) -> Option<u16> {
    release_year(Some(text), None, None)
}

#[test]
fn reads_the_year_of_every_common_date_form() {
    for (text, year) in [
        ("2019", 2019),
        ("2019-05-03", 2019),
        ("2019-05-03T07:00:00Z", 2019),
        (" 2012/06 ", 2012),
        ("20240115", 2024),
        ("1000", 1000),
        ("9999", 9999),
    ] {
        assert_eq!(recorded(text), Some(year), "{text:?}");
    }
}

#[test]
fn text_without_a_four_digit_year_gives_none() {
    for text in ["", "   ", "abcd", "99", "0000", "0999", "19é9", "二〇一九"] {
        assert_eq!(recorded(text), None, "{text:?}");
    }
    assert_eq!(release_year(None, None, None), None);
}

#[test]
fn the_recording_date_comes_before_the_year_and_the_original_date() {
    assert_eq!(
        release_year(Some("2019-05-03"), Some("2018"), Some("1975")),
        Some(2019)
    );
    assert_eq!(release_year(None, Some("2018"), Some("1975")), Some(2018));
    assert_eq!(release_year(None, None, Some("1975-10-31")), Some(1975));
}

#[test]
fn an_unreadable_value_falls_back_to_the_next_one() {
    assert_eq!(
        release_year(Some("unknown"), Some("2018"), Some("1975")),
        Some(2018)
    );
    assert_eq!(release_year(Some(""), Some("0"), Some("1975")), Some(1975));
}
