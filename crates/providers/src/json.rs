//! Reading loosely shaped answers. Indexing a missing field of a `Value` gives null, so a path that
//! is not there reads as "nothing".

use serde_json::{Map, Value};

/// A trimmed string that is not empty.
pub(crate) fn text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

/// [`text`] as a string of its own.
pub(crate) fn owned(value: &Value) -> Option<String> {
    text(value).map(str::to_string)
}

/// The elements of an array; none when the value is something else.
pub(crate) fn rows(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

/// Walks the tree from the top. `visit` tells whether it took an object; only the children of the
/// others are walked too.
pub(crate) fn walk(node: &Value, visit: &mut impl FnMut(&Map<String, Value>) -> bool) {
    match node {
        Value::Object(map) => {
            if !visit(map) {
                map.values().for_each(|child| walk(child, visit));
            }
        }
        Value::Array(children) => children.iter().for_each(|child| walk(child, visit)),
        _ => {}
    }
}
