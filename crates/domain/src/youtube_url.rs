//! YouTube addresses, as far as the app needs to read them.

/// The video a YouTube or YouTube Music address names: `watch?v=`, `youtu.be/` or `/shorts/`.
///
/// `None` for anything else, and for an address that also names a list: such an address was once
/// stored for every song of that list.
pub fn video_id(address: &str) -> Option<&str> {
    let address = address.trim();
    let scheme = address.get(..8)?;
    if !scheme.eq_ignore_ascii_case("https://") {
        return None;
    }
    let rest = address[8..].split('#').next()?;
    let (location, query) = rest.split_once('?').unwrap_or((rest, ""));
    let (authority, path) = location.split_once('/').unwrap_or((location, ""));
    let host = authority
        .split_once(':')
        .map_or(authority, |(host, _port)| host)
        .to_ascii_lowercase();
    if query_value(query, "list").is_some() {
        return None;
    }
    let mut segments = path.split('/');
    let first = segments.next().unwrap_or_default();
    let id = if host == "youtu.be" {
        first
    } else if host == "youtube.com" || host.ends_with(".youtube.com") {
        match first {
            "watch" => query_value(query, "v")?,
            "shorts" => segments.next()?,
            _ => return None,
        }
    } else {
        return None;
    };
    let plain = !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    plain.then_some(id)
}

fn query_value<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        (key == name).then_some(value)
    })
}
