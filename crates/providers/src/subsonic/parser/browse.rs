//! Genres and the shelves of the browse pages.

use super::*;

/// Synthetic discovery shelves shown alongside server genres in `"Browse all"`.
pub const SMART_SHELVES: &[(&str, &str)] = &[
    ("__shelf:newest", "Recently Added"),
    ("__shelf:recent", "Recently Played"),
    ("__shelf:frequent", "Most Played"),
    ("__shelf:starred", "Favorites"),
    ("__shelf:random", "Random Mix"),
];

pub fn parse_genres_to_categories(body: &Value) -> Result<Vec<BrowseCategory>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let mut categories: Vec<BrowseCategory> = SMART_SHELVES
        .iter()
        .map(|(id, title)| BrowseCategory {
            id: (*id).to_string(),
            provider_id: PROVIDER_ID.to_string(),
            title: (*title).to_string(),
            params: None,
            cover_url: None,
            section: Some("Discover".to_string()),
            accent_color: None,
        })
        .collect();

    if let Some(genres) = root
        .get("genres")
        .and_then(|g| g.get("genre"))
        .and_then(Value::as_array)
    {
        for g in genres {
            let Some(name) = g.get("value").and_then(Value::as_str).map(str::trim) else {
                continue;
            };
            if name.is_empty() {
                continue;
            }
            categories.push(BrowseCategory {
                id: format!("genre:{name}"),
                provider_id: PROVIDER_ID.to_string(),
                title: name.to_string(),
                params: Some(name.to_string()),
                cover_url: None,
                section: Some("Genres".to_string()),
                accent_color: None,
            });
        }
    }
    Ok(categories)
}

pub fn parse_album_list2_section(
    body: &Value,
    section_id: &str,
    title: &str,
) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let albums = root
        .get("albumList2")
        .and_then(|a| a.get("album"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_album).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: section_id.to_string(),
        title: title.to_string(),
        items: albums,
    })
}

pub fn parse_songs_by_genre_section(
    body: &Value,
    section_id: &str,
    title: &str,
) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let songs = root
        .get("songsByGenre")
        .and_then(|s| s.get("song"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: section_id.to_string(),
        title: title.to_string(),
        items: songs,
    })
}

pub fn parse_starred2_sections(body: &Value) -> Result<Vec<BrowseSection>, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let Some(starred) = root.get("starred2") else {
        return Ok(Vec::new());
    };
    let mut sections = Vec::new();
    if let Some(songs) = starred.get("song").and_then(Value::as_array) {
        let items: Vec<_> = songs.iter().filter_map(parse_song).collect();
        if !items.is_empty() {
            sections.push(BrowseSection {
                id: "starred-songs".to_string(),
                title: "Songs".to_string(),
                items,
            });
        }
    }
    if let Some(albums) = starred.get("album").and_then(Value::as_array) {
        let items: Vec<_> = albums.iter().filter_map(parse_album).collect();
        if !items.is_empty() {
            sections.push(BrowseSection {
                id: "starred-albums".to_string(),
                title: "Albums".to_string(),
                items,
            });
        }
    }
    Ok(sections)
}

pub fn parse_random_songs_section(body: &Value) -> Result<BrowseSection, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let songs = root
        .get("randomSongs")
        .and_then(|r| r.get("song"))
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(BrowseSection {
        id: "random-songs".to_string(),
        title: "Songs".to_string(),
        items: songs,
    })
}
