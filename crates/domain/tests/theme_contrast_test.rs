//! Built-in themes keep readable text: every text and accent token reaches WCAG AA
//! (4.5:1) on every background the UI paints it on, and stored copies of built-in
//! themes are upgraded to the current colours without losing user changes.

use domain::{default_themes, upgrade_builtin_theme, Theme};

const WCAG_AA: f64 = 4.5;
/// Button text (`text_on_accent`) on an accent fill: WCAG AA for large / bold text.
const WCAG_AA_LARGE: f64 = 3.0;
/// Weakest surface opacity of the surface slider (`SURFACE_OPACITY_MIN` in the frontend)
/// and the default, plus fully opaque. Each produces a different composited background.
const SURFACE_OPACITIES: [f64; 3] = [0.1, 0.7, 1.0];

type Rgb = [f64; 3];

fn parse_color(css: &str) -> (Rgb, f64) {
    let css = css.trim();
    if let Some(hex) = css.strip_prefix('#') {
        let channel = |i: usize| f64::from(u8::from_str_radix(&hex[i..i + 2], 16).unwrap());
        return ([channel(0), channel(2), channel(4)], 1.0);
    }
    let inner = css
        .split_once('(')
        .and_then(|(_, rest)| rest.strip_suffix(')'))
        .unwrap_or_else(|| panic!("unsupported colour {css}"));
    let parts: Vec<f64> = inner
        .split(',')
        .map(|p| p.trim().parse().unwrap())
        .collect();
    (
        [parts[0], parts[1], parts[2]],
        parts.get(3).copied().unwrap_or(1.0),
    )
}

fn rgb(css: &str) -> Rgb {
    parse_color(css).0
}

fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb {
    [0, 1, 2].map(|i| a[i] * (1.0 - t) + b[i] * t)
}

fn luminance(c: Rgb) -> f64 {
    let lin = |v: f64| {
        let v = v / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

fn contrast(a: Rgb, b: Rgb) -> f64 {
    let (la, lb) = (luminance(a), luminance(b));
    (la.max(lb) + 0.05) / (la.min(lb) + 0.05)
}

/// Every opaque background text can sit on, as `theme.css` and `useThemeManager` build them.
fn backgrounds(theme: &Theme) -> Vec<(String, Rgb)> {
    let t = &theme.tokens;
    let deep = rgb(&t.bg_deep);
    // `--ink` and `--field` in src/styles/theme.css.
    let ink = mix(deep, rgb(&t.accent_purple), 0.05);
    let field = mix(ink, rgb(&t.text_primary), 0.05);
    let mut out = vec![
        ("bg_deep".to_string(), deep),
        ("ink".to_string(), ink),
        ("field".to_string(), field),
    ];
    for (name, token) in [
        ("bg_surface", &t.bg_surface),
        ("bg_surface_hover", &t.bg_surface_hover),
        ("bg_card", &t.bg_card),
    ] {
        let fill = rgb(token);
        for opacity in SURFACE_OPACITIES {
            out.push((format!("{name}@{opacity}"), mix(deep, fill, opacity)));
        }
    }
    out
}

#[test]
fn builtin_text_and_accent_tokens_meet_wcag_aa_on_every_background() {
    let mut failures = Vec::new();
    for theme in default_themes() {
        let t = &theme.tokens;
        let text_tokens = [
            ("text_primary", &t.text_primary),
            ("text_secondary", &t.text_secondary),
            ("text_muted", &t.text_muted),
            ("accent_pink", &t.accent_pink),
            ("accent_purple", &t.accent_purple),
            ("accent_cyan", &t.accent_cyan),
            ("accent_green", &t.accent_green),
            ("accent_amber", &t.accent_amber),
        ];
        for (token, value) in text_tokens {
            for (bg_name, bg) in backgrounds(&theme) {
                let ratio = contrast(rgb(value), bg);
                if ratio < WCAG_AA {
                    failures.push(format!(
                        "{}: {token} {value} on {bg_name} = {ratio:.2}",
                        theme.id
                    ));
                }
            }
        }
    }
    assert!(
        failures.is_empty(),
        "low contrast:\n{}",
        failures.join("\n")
    );
}

/// Primary buttons (pink to purple gradient), selected tabs, chips and queue rows draw
/// `text_on_accent` on a solid `accent_pink` or `accent_purple` fill.
#[test]
fn button_text_stays_readable_on_builtin_accent_fills() {
    for theme in default_themes() {
        let t = &theme.tokens;
        for (token, fill) in [
            ("accent_pink", &t.accent_pink),
            ("accent_purple", &t.accent_purple),
        ] {
            let ratio = contrast(rgb(&t.text_on_accent), rgb(fill));
            assert!(
                ratio >= WCAG_AA_LARGE,
                "{}: text_on_accent {} on {token} {fill} = {ratio:.2}",
                theme.id,
                t.text_on_accent
            );
        }
    }
}

#[test]
fn theme_json_without_text_on_accent_defaults_to_white_and_upgrades() {
    let mut value = serde_json::to_value(find_default("tokyo-midnight")).unwrap();
    value["tokens"]
        .as_object_mut()
        .unwrap()
        .remove("text_on_accent");
    let mut legacy: Theme = serde_json::from_value(value).unwrap();
    assert_eq!(legacy.tokens.text_on_accent, "#ffffff");

    assert!(upgrade_builtin_theme(&mut legacy));
    assert_eq!(legacy.tokens, find_default("tokyo-midnight").tokens);
}

fn find_default(id: &str) -> Theme {
    default_themes().into_iter().find(|t| t.id == id).unwrap()
}

#[test]
fn upgrade_replaces_retired_builtin_colours_and_keeps_user_settings() {
    let current = find_default("gothic-in-extremo");
    let mut stored = current.clone();
    stored.tokens.text_muted = "#78716C".to_string();
    stored.tokens.accent_purple = "#881337".to_string();
    stored.background_ref = Some("wallpaper.png".to_string());
    stored.overlay_opacity = 0.7;
    stored.blur_radius = 3.0;

    assert!(upgrade_builtin_theme(&mut stored));

    assert_eq!(stored.tokens, current.tokens);
    assert_eq!(stored.background_ref.as_deref(), Some("wallpaper.png"));
    assert_eq!(stored.overlay_opacity, 0.7);
    assert_eq!(stored.blur_radius, 3.0);
}

#[test]
fn upgrade_keeps_colours_the_user_changed() {
    let mut stored = find_default("cyber-kitsune");
    stored.tokens.text_muted = "#123456".to_string();
    stored.tokens.accent_pink = "#f43f5e".to_string();

    assert!(upgrade_builtin_theme(&mut stored));

    assert_eq!(stored.tokens.text_muted, "#123456");
    assert_eq!(
        stored.tokens.accent_pink,
        find_default("cyber-kitsune").tokens.accent_pink
    );
}

#[test]
fn upgrade_is_a_no_op_for_current_and_custom_themes() {
    for mut theme in default_themes() {
        assert!(!upgrade_builtin_theme(&mut theme), "{}", theme.id);
    }

    let mut custom = find_default("cyber-kitsune");
    custom.id = "my-theme".to_string();
    custom.tokens.text_muted = "#64748b".to_string();
    assert!(!upgrade_builtin_theme(&mut custom));
    assert_eq!(custom.tokens.text_muted, "#64748b");
}
