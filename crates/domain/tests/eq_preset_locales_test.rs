//! Every built-in equalizer preset has a name in every UI language, so none falls back to English.

use domain::equalizer::EqualizerPreset;
use std::path::PathBuf;

const LOCALES: [&str; 11] = [
    "en", "pl", "de", "fi", "la", "es", "pt-BR", "fr", "ru", "ja", "zh-CN",
];

fn locale_names(lang: &str) -> serde_json::Map<String, serde_json::Value> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../src/locales")
        .join(format!("{lang}.json"));
    let raw = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let json: serde_json::Value = serde_json::from_str(&raw).expect("valid locale JSON");
    json["dsp"]["eqPreset"]
        .as_object()
        .expect("dsp.eqPreset is an object")
        .clone()
}

#[test]
fn every_default_eq_preset_is_named_in_every_language() {
    let ids: Vec<String> = EqualizerPreset::default_presets()
        .into_iter()
        .map(|preset| preset.id)
        .collect();
    assert!(ids.len() >= 20, "the preset list is not empty");

    for lang in LOCALES {
        let names = locale_names(lang);
        let missing: Vec<&String> = ids
            .iter()
            .filter(|id| {
                names
                    .get(id.as_str())
                    .and_then(|v| v.as_str())
                    .is_none_or(str::is_empty)
            })
            .collect();
        assert!(
            missing.is_empty(),
            "{lang} lacks eqPreset names for {missing:?}"
        );
    }
}
