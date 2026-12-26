use super::helpers::runs_text;
use serde_json::Value;
use std::collections::HashSet;

/// The text suggestions of a `music/get_search_suggestions` answer, at most `limit`.
///
/// YouTube Music lays the same answer out in one of two ways, picked anew for every request, so
/// the whole tree is walked. The songs and artists it matches directly are left out.
pub fn parse_search_suggestions(body: &Value, limit: usize) -> Vec<String> {
    let mut texts = Vec::new();
    collect(body, &mut texts);
    let mut seen = HashSet::new();
    texts
        .into_iter()
        .filter(|text| !text.is_empty() && seen.insert(text.to_lowercase()))
        .take(limit)
        .collect()
}

fn collect(node: &Value, out: &mut Vec<String>) {
    match node {
        Value::Object(map) => {
            if let Some(renderer) = map.get("searchSuggestionRenderer") {
                out.extend(suggestion_text(renderer));
                return;
            }
            map.values().for_each(|child| collect(child, out));
        }
        Value::Array(rows) => rows.iter().for_each(|child| collect(child, out)),
        _ => {}
    }
}

/// What a suggestion searches for, or else the words it shows.
fn suggestion_text(renderer: &Value) -> Option<String> {
    renderer
        .pointer("/navigationEndpoint/searchEndpoint/query")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| renderer.get("suggestion").and_then(runs_text))
        .map(|text| text.trim().to_string())
}
