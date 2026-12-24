//! Themes come from files other people made: their colours must not carry anything else.

use domain::default_themes;

#[test]
fn built_in_themes_are_valid() {
    for theme in default_themes() {
        theme.validate().unwrap();
    }
}

#[test]
fn a_token_must_be_a_plain_colour_or_shadow() {
    let with_background = |value: &str| {
        let mut theme = default_themes().remove(0);
        theme.tokens.bg_deep = value.to_string();
        theme.validate()
    };
    for allowed in [
        "#0a0b10",
        "rgb(10 20 30 / 50%)",
        "0 0 25px rgba(1, 2, 3, 0.25)",
    ] {
        assert!(with_background(allowed).is_ok(), "{allowed}");
    }
    let too_long = "a".repeat(500);
    for refused in [
        "url(https://example.com/a.png)",
        "URL(//example.com/a)",
        "u\\72l(//example.com/a)",
        "image-set('https://example.com/a' 1x)",
        "red; background: blue",
        "red } body { display: none",
        too_long.as_str(),
    ] {
        assert!(with_background(refused).is_err(), "{refused}");
    }
}
