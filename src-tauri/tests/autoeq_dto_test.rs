//! JSON shape of the AutoEQ catalog commands. `src/types/autoeq.ts` mirrors these field names.

use domain::autoeq::{AutoEqForm, AutoEqIndexEntry, AutoEqPage, FixedBandProfile};
use metadata::autoeq::CatalogStatus;
use serde_json::json;

#[test]
fn catalog_status_serialises_with_snake_case_fields() {
    let status = CatalogStatus {
        cached: true,
        entry_count: 8850,
        fetched_at_secs: Some(1_790_000_000),
        stale: false,
        sources: vec!["oratory1990".into(), "crinacle".into()],
    };
    assert_eq!(
        serde_json::to_value(status).unwrap(),
        json!({
            "cached": true,
            "entry_count": 8850,
            "fetched_at_secs": 1_790_000_000u64,
            "stale": false,
            "sources": ["oratory1990", "crinacle"],
        })
    );
}

#[test]
fn an_empty_catalog_status_has_no_timestamp() {
    let status = CatalogStatus {
        cached: false,
        entry_count: 0,
        fetched_at_secs: None,
        stale: false,
        sources: Vec::new(),
    };
    let value = serde_json::to_value(status).unwrap();
    assert_eq!(value["fetched_at_secs"], serde_json::Value::Null);
}

#[test]
fn a_search_page_lists_entries_with_a_kebab_case_form() {
    let page = AutoEqPage {
        total: 2,
        items: vec![AutoEqIndexEntry {
            name: "Sennheiser HD 600".into(),
            source: "crinacle".into(),
            rig: "GRAS 43AG-7".into(),
            form: AutoEqForm::OverEar,
        }],
    };
    assert_eq!(
        serde_json::to_value(page).unwrap(),
        json!({
            "total": 2,
            "items": [{
                "name": "Sennheiser HD 600",
                "source": "crinacle",
                "rig": "GRAS 43AG-7",
                "form": "over-ear",
            }],
        })
    );
}

#[test]
fn a_profile_carries_the_preamp_and_ten_bands() {
    let profile = FixedBandProfile {
        preamp_db: -7.5,
        bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1.0, 3.9, -6.5],
    };
    let value = serde_json::to_value(profile).unwrap();
    assert_eq!(value["preamp_db"], -7.5);
    assert_eq!(value["bands"].as_array().unwrap().len(), 10);
}
