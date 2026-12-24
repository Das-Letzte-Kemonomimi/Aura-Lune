//! Visual theme domain (Anime Theme Engine).
//!
//! Per ADR 0006 and AGENTS.md:
//! a theme holds a set of CSS tokens, an optional user background,
//! the overlay opacity and blur sliders, and attribution.

use crate::DomainError;
use serde::{Deserialize, Serialize};

/// Visual CSS variable tokens of a theme.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ThemeTokens {
    pub bg_deep: String,
    pub bg_surface: String,
    pub bg_surface_hover: String,
    pub bg_card: String,
    pub border_subtle: String,
    pub border_accent: String,
    pub accent_pink: String,
    pub accent_purple: String,
    pub accent_cyan: String,
    pub accent_green: String,
    pub accent_amber: String,
    pub text_primary: String,
    pub text_secondary: String,
    pub text_muted: String,
    /// Text and icons drawn on a solid accent fill (primary buttons, selected tabs).
    /// Themes exported before this token existed fall back to white.
    #[serde(default = "default_text_on_accent")]
    pub text_on_accent: String,
    pub shadow_glow: String,
    pub shadow_card: String,
}

fn default_text_on_accent() -> String {
    "#ffffff".to_string()
}

/// Longest theme ID, name or token, in bytes.
const MAX_THEME_TEXT_LEN: usize = 200;

/// Whether `value` can only be a colour or a shadow. Themes come from files other people made, and
/// their tokens end up in style sheets: anything that could load a file or end the declaration is
/// refused.
fn is_plain_css_value(value: &str) -> bool {
    value.len() <= MAX_THEME_TEXT_LEN
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || " #(),.%+-/".contains(c))
        && !value.to_ascii_lowercase().contains("url(")
}

/// Full definition of a UI theme.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub schema_version: u32,
    pub tokens: ThemeTokens,
    pub background_ref: Option<String>,
    pub overlay_opacity: f32, // Range: 0.0 - 0.9
    pub blur_radius: f32,     // Range: 0.0 - 30.0 px
    pub attribution: Option<String>,
}

impl Theme {
    /// Validates the theme parameters for safety and UI ranges.
    pub fn validate(&self) -> Result<(), DomainError> {
        if self.schema_version != 1 {
            return Err(DomainError::Validation(format!(
                "Unsupported schema version: {}",
                self.schema_version
            )));
        }
        if self.id.trim().is_empty() {
            return Err(DomainError::Validation(
                "Theme ID must not be empty".to_string(),
            ));
        }
        if self.name.trim().is_empty() {
            return Err(DomainError::Validation(
                "Theme name must not be empty".to_string(),
            ));
        }
        if self.id.len() > MAX_THEME_TEXT_LEN || self.name.len() > MAX_THEME_TEXT_LEN {
            return Err(DomainError::Validation(
                "Theme ID and name are too long".to_string(),
            ));
        }
        if let Some(name) = self.tokens.first_unsafe() {
            return Err(DomainError::Validation(format!(
                "The theme token '{name}' is not a plain CSS colour or shadow"
            )));
        }
        if !(0.0..=0.9).contains(&self.overlay_opacity) {
            return Err(DomainError::Validation(
                "overlay_opacity must be within 0.0 - 0.9".to_string(),
            ));
        }
        if !(0.0..=30.0).contains(&self.blur_radius) {
            return Err(DomainError::Validation(
                "blur_radius must be within 0.0 - 30.0 px".to_string(),
            ));
        }
        Ok(())
    }
}

impl ThemeTokens {
    /// Name of the first token that is more than a colour or a shadow.
    fn first_unsafe(&self) -> Option<&'static str> {
        [
            ("bg_deep", &self.bg_deep),
            ("bg_surface", &self.bg_surface),
            ("bg_surface_hover", &self.bg_surface_hover),
            ("bg_card", &self.bg_card),
            ("border_subtle", &self.border_subtle),
            ("border_accent", &self.border_accent),
            ("accent_pink", &self.accent_pink),
            ("accent_purple", &self.accent_purple),
            ("accent_cyan", &self.accent_cyan),
            ("accent_green", &self.accent_green),
            ("accent_amber", &self.accent_amber),
            ("text_primary", &self.text_primary),
            ("text_secondary", &self.text_secondary),
            ("text_muted", &self.text_muted),
            ("text_on_accent", &self.text_on_accent),
            ("shadow_glow", &self.shadow_glow),
            ("shadow_card", &self.shadow_card),
        ]
        .into_iter()
        .find_map(|(name, value)| (!is_plain_css_value(value)).then_some(name))
    }

    /// The token named like its field (`"text_muted"`), for data-driven upgrades.
    fn get_mut(&mut self, name: &str) -> Option<&mut String> {
        Some(match name {
            "bg_deep" => &mut self.bg_deep,
            "bg_surface" => &mut self.bg_surface,
            "bg_surface_hover" => &mut self.bg_surface_hover,
            "bg_card" => &mut self.bg_card,
            "border_subtle" => &mut self.border_subtle,
            "border_accent" => &mut self.border_accent,
            "accent_pink" => &mut self.accent_pink,
            "accent_purple" => &mut self.accent_purple,
            "accent_cyan" => &mut self.accent_cyan,
            "accent_green" => &mut self.accent_green,
            "accent_amber" => &mut self.accent_amber,
            "text_primary" => &mut self.text_primary,
            "text_secondary" => &mut self.text_secondary,
            "text_muted" => &mut self.text_muted,
            "text_on_accent" => &mut self.text_on_accent,
            "shadow_glow" => &mut self.shadow_glow,
            "shadow_card" => &mut self.shadow_card,
            _ => return None,
        })
    }
}

/// Token values that earlier releases shipped in the built-in themes and that were later
/// changed to reach WCAG AA contrast: `(theme id, token, retired value)`.
const RETIRED_BUILTIN_TOKENS: &[(&str, &str, &str)] = &[
    ("cyber-kitsune", "accent_pink", "#f43f5e"),
    ("cyber-kitsune", "accent_purple", "#a855f7"),
    ("cyber-kitsune", "text_muted", "#64748b"),
    ("sakura-blossom", "accent_purple", "#db2777"),
    ("sakura-blossom", "text_muted", "#be185d"),
    ("tokyo-midnight", "accent_purple", "#0284c7"),
    ("tokyo-midnight", "text_muted", "#0369a1"),
    ("retro-synthwave", "accent_pink", "#f43f5e"),
    ("retro-synthwave", "accent_purple", "#9333ea"),
    ("retro-synthwave", "text_muted", "#b45309"),
    ("evangelion-01", "accent_purple", "#9d4edd"),
    ("evangelion-01", "text_muted", "#747d8c"),
    ("lofi-chillroom", "text_muted", "#92400e"),
    ("gothic-in-extremo", "accent_pink", "#e11d48"),
    ("gothic-in-extremo", "accent_purple", "#881337"),
    ("gothic-in-extremo", "accent_amber", "#dc2626"),
    ("gothic-in-extremo", "text_muted", "#78716c"),
    // Pastel accents: white button text was below 3:1, so these themes use dark text.
    ("sakura-blossom", "text_on_accent", "#ffffff"),
    ("tokyo-midnight", "text_on_accent", "#ffffff"),
    ("lofi-chillroom", "text_on_accent", "#ffffff"),
];

/// Brings a stored copy of a built-in theme up to the current default colours.
///
/// Only tokens that still hold a retired default value are replaced, so a colour the user
/// changed (for example through a JSON import over a built-in id) is kept. The background,
/// overlay and blur settings are never touched. Returns `true` when a token changed.
pub fn upgrade_builtin_theme(theme: &mut Theme) -> bool {
    let Some(mut current) = builtin_theme(&theme.id) else {
        return false;
    };
    let mut changed = false;
    for &(_, token, retired) in RETIRED_BUILTIN_TOKENS
        .iter()
        .filter(|(id, _, _)| *id == theme.id)
    {
        let (Some(stored), Some(fresh)) =
            (theme.tokens.get_mut(token), current.tokens.get_mut(token))
        else {
            continue;
        };
        if stored.eq_ignore_ascii_case(retired) {
            stored.clone_from(fresh);
            changed = true;
        }
    }
    changed
}

/// The theme of a fresh install, and the one to fall back to.
pub const DEFAULT_THEME_ID: &str = "cyber-kitsune";

/// The original of a theme that ships with the app.
pub fn builtin_theme(id: &str) -> Option<Theme> {
    default_themes().into_iter().find(|theme| theme.id == id)
}

/// Default Auralune anime theme presets.
pub fn default_themes() -> Vec<Theme> {
    vec![
        Theme {
            id: "cyber-kitsune".to_string(),
            name: "Cyber-Kitsune".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#090a12".to_string(),
                bg_surface: "rgba(18, 20, 36, 0.75)".to_string(),
                bg_surface_hover: "rgba(28, 32, 54, 0.85)".to_string(),
                bg_card: "rgba(25, 28, 48, 0.6)".to_string(),
                border_subtle: "rgba(255, 255, 255, 0.08)".to_string(),
                border_accent: "rgba(168, 85, 247, 0.35)".to_string(),
                accent_pink: "#f94462".to_string(),
                accent_purple: "#b163ff".to_string(),
                accent_cyan: "#06b6d4".to_string(),
                accent_green: "#10b981".to_string(),
                accent_amber: "#f59e0b".to_string(),
                text_primary: "#f8fafc".to_string(),
                text_secondary: "#94a3b8".to_string(),
                text_muted: "#7a8ba2".to_string(),
                text_on_accent: "#ffffff".to_string(),
                shadow_glow: "0 0 25px rgba(168, 85, 247, 0.25)".to_string(),
                shadow_card: "0 10px 30px rgba(0, 0, 0, 0.45)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.4,
            blur_radius: 8.0,
            attribution: Some("Auralune Core Design System".to_string()),
        },
        Theme {
            id: "sakura-blossom".to_string(),
            name: "Sakura Blossom".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#1a0f18".to_string(),
                bg_surface: "rgba(45, 22, 38, 0.75)".to_string(),
                bg_surface_hover: "rgba(65, 30, 55, 0.85)".to_string(),
                bg_card: "rgba(50, 25, 42, 0.6)".to_string(),
                border_subtle: "rgba(244, 114, 182, 0.15)".to_string(),
                border_accent: "rgba(236, 72, 153, 0.45)".to_string(),
                accent_pink: "#f472b6".to_string(),
                accent_purple: "#ff4f94".to_string(),
                accent_cyan: "#fbcfe8".to_string(),
                accent_green: "#a7f3d0".to_string(),
                accent_amber: "#fde047".to_string(),
                text_primary: "#fff1f2".to_string(),
                text_secondary: "#fbcfe8".to_string(),
                text_muted: "#f8588c".to_string(),
                text_on_accent: "#1a0f18".to_string(),
                shadow_glow: "0 0 25px rgba(244, 114, 182, 0.3)".to_string(),
                shadow_card: "0 10px 30px rgba(26, 15, 24, 0.6)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.35,
            blur_radius: 12.0,
            attribution: Some("Pastel anime sakura aesthetics".to_string()),
        },
        Theme {
            id: "tokyo-midnight".to_string(),
            name: "Tokyo Midnight".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#030712".to_string(),
                bg_surface: "rgba(15, 23, 42, 0.75)".to_string(),
                bg_surface_hover: "rgba(30, 41, 59, 0.85)".to_string(),
                bg_card: "rgba(15, 23, 42, 0.6)".to_string(),
                border_subtle: "rgba(56, 189, 248, 0.12)".to_string(),
                border_accent: "rgba(2, 132, 199, 0.45)".to_string(),
                accent_pink: "#38bdf8".to_string(),
                accent_purple: "#2b98dc".to_string(),
                accent_cyan: "#06b6d4".to_string(),
                accent_green: "#14b8a6".to_string(),
                accent_amber: "#38bdf8".to_string(),
                text_primary: "#f0f9ff".to_string(),
                text_secondary: "#bae6fd".to_string(),
                text_muted: "#4597d2".to_string(),
                text_on_accent: "#030712".to_string(),
                shadow_glow: "0 0 25px rgba(2, 132, 199, 0.3)".to_string(),
                shadow_card: "0 10px 30px rgba(3, 7, 18, 0.7)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.45,
            blur_radius: 10.0,
            attribution: Some("Deep night cyber neon".to_string()),
        },
        Theme {
            id: "retro-synthwave".to_string(),
            name: "Retro Synthwave".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#13091f".to_string(),
                bg_surface: "rgba(36, 14, 56, 0.75)".to_string(),
                bg_surface_hover: "rgba(52, 20, 82, 0.85)".to_string(),
                bg_card: "rgba(40, 16, 64, 0.6)".to_string(),
                border_subtle: "rgba(245, 158, 11, 0.15)".to_string(),
                border_accent: "rgba(244, 63, 94, 0.45)".to_string(),
                accent_pink: "#fe4966".to_string(),
                accent_purple: "#af6aff".to_string(),
                accent_cyan: "#06b6d4".to_string(),
                accent_green: "#10b981".to_string(),
                accent_amber: "#f59e0b".to_string(),
                text_primary: "#fffbeb".to_string(),
                text_secondary: "#fde68a".to_string(),
                text_muted: "#d67235".to_string(),
                text_on_accent: "#ffffff".to_string(),
                shadow_glow: "0 0 25px rgba(245, 158, 11, 0.35)".to_string(),
                shadow_card: "0 10px 30px rgba(19, 9, 31, 0.65)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.4,
            blur_radius: 14.0,
            attribution: Some("80s Outrun Sunset aesthetics".to_string()),
        },
        Theme {
            id: "evangelion-01".to_string(),
            name: "Evangelion Unit-01".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#120824".to_string(),
                bg_surface: "rgba(28, 14, 50, 0.80)".to_string(),
                bg_surface_hover: "rgba(42, 20, 74, 0.90)".to_string(),
                bg_card: "rgba(32, 16, 58, 0.65)".to_string(),
                border_subtle: "rgba(57, 255, 20, 0.20)".to_string(),
                border_accent: "rgba(57, 255, 20, 0.55)".to_string(),
                accent_pink: "#ff4757".to_string(),
                accent_purple: "#b264f4".to_string(),
                accent_cyan: "#39ff14".to_string(),
                accent_green: "#2ed573".to_string(),
                accent_amber: "#ffa502".to_string(),
                text_primary: "#f1f2f6".to_string(),
                text_secondary: "#70a1ff".to_string(),
                text_muted: "#818a99".to_string(),
                text_on_accent: "#ffffff".to_string(),
                shadow_glow: "0 0 28px rgba(57, 255, 20, 0.35)".to_string(),
                shadow_card: "0 10px 30px rgba(18, 8, 36, 0.70)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.45,
            blur_radius: 10.0,
            attribution: Some("EVA-01 mecha bio-hazard anime aesthetics".to_string()),
        },
        Theme {
            id: "lofi-chillroom".to_string(),
            name: "Lofi Chillroom".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#15100e".to_string(),
                bg_surface: "rgba(38, 25, 20, 0.80)".to_string(),
                bg_surface_hover: "rgba(54, 35, 28, 0.90)".to_string(),
                bg_card: "rgba(44, 28, 22, 0.65)".to_string(),
                border_subtle: "rgba(245, 158, 11, 0.18)".to_string(),
                border_accent: "rgba(217, 119, 6, 0.45)".to_string(),
                accent_pink: "#fb7185".to_string(),
                accent_purple: "#d97706".to_string(),
                accent_cyan: "#84cc16".to_string(),
                accent_green: "#a3e635".to_string(),
                accent_amber: "#f59e0b".to_string(),
                text_primary: "#fffbeb".to_string(),
                text_secondary: "#fde68a".to_string(),
                text_muted: "#d1794d".to_string(),
                text_on_accent: "#15100e".to_string(),
                shadow_glow: "0 0 25px rgba(245, 158, 11, 0.28)".to_string(),
                shadow_card: "0 10px 30px rgba(21, 16, 14, 0.65)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.35,
            blur_radius: 12.0,
            attribution: Some("Cozy anime study desk & warm ambient lamp".to_string()),
        },
        Theme {
            id: "gothic-in-extremo".to_string(),
            name: "Gothic 1999 (In Extremo)".to_string(),
            schema_version: 1,
            tokens: ThemeTokens {
                bg_deep: "#080507".to_string(),
                bg_surface: "rgba(22, 13, 17, 0.88)".to_string(),
                bg_surface_hover: "rgba(38, 20, 26, 0.94)".to_string(),
                bg_card: "rgba(28, 15, 21, 0.75)".to_string(),
                border_subtle: "rgba(225, 29, 72, 0.20)".to_string(),
                border_accent: "rgba(239, 68, 68, 0.60)".to_string(),
                accent_pink: "#f43757".to_string(),
                accent_purple: "#d25c73".to_string(),
                accent_cyan: "#f97316".to_string(),
                accent_green: "#d97706".to_string(),
                accent_amber: "#f13f39".to_string(),
                text_primary: "#fef2f2".to_string(),
                text_secondary: "#fecdd3".to_string(),
                text_muted: "#89827d".to_string(),
                text_on_accent: "#ffffff".to_string(),
                shadow_glow: "0 0 28px rgba(225, 29, 72, 0.40), 0 0 12px rgba(249, 115, 22, 0.30)".to_string(),
                shadow_card: "0 10px 32px rgba(5, 3, 5, 0.90)".to_string(),
            },
            background_ref: None,
            overlay_opacity: 0.50,
            blur_radius: 14.0,
            attribution: Some("Dark medieval gothic metal, blackened iron & crimson embers (In Extremo 1999 aesthetic)".to_string()),
        },
    ]
}
