use auralune_desktop::commands::fonts::parse_font_families;

#[test]
fn parses_sorted_unique_visible_families() {
    let output = "Noto Sans\n  adwaita Sans \n\n.Hidden UI\nNoto Sans\nDejaVu Serif\n";

    assert_eq!(
        parse_font_families(output),
        ["adwaita Sans", "DejaVu Serif", "Noto Sans"]
    );
}

#[test]
fn empty_output_gives_no_families() {
    assert!(parse_font_families("").is_empty());
}
