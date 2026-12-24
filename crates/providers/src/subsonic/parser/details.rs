//! Pages of one album, playlist or artist.

use super::*;

pub fn parse_album_detail(body: &Value) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let album = root
        .get("album")
        .ok_or_else(|| ProviderError::NotFound("Album not found".to_string()))?;
    let id = album
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = album
        .get("name")
        .or_else(|| album.get("title"))
        .and_then(Value::as_str)
        .unwrap_or("Album")
        .to_string();
    let subtitle = album
        .get("artist")
        .and_then(Value::as_str)
        .map(str::to_string);
    let cover_url = cover_url_from_val(album);
    let tracks = album
        .get("song")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Album,
        title,
        subtitle,
        cover_url,
        tracks,
    })
}

pub fn parse_playlist_detail(body: &Value) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(body)?;
    let pl = root
        .get("playlist")
        .ok_or_else(|| ProviderError::NotFound("Playlist not found".to_string()))?;
    let id = pl
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = pl
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Playlist")
        .to_string();
    let subtitle = pl.get("owner").and_then(Value::as_str).map(str::to_string);
    let cover_url = cover_url_from_val(pl);
    let tracks = pl
        .get("entry")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(parse_song).collect())
        .unwrap_or_default();
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Playlist,
        title,
        subtitle,
        cover_url,
        tracks,
    })
}

pub fn parse_artist_detail(
    artist_body: &Value,
    top_songs_body: Option<&Value>,
) -> Result<CollectionDetail, ProviderError> {
    let root = unwrap_subsonic_response(artist_body)?;
    let artist = root
        .get("artist")
        .ok_or_else(|| ProviderError::NotFound("Artist not found".to_string()))?;
    let id = artist
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let title = artist
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or("Artist")
        .to_string();
    let cover_url = cover_url_from_val(artist);

    let mut tracks: Vec<CatalogItem> = Vec::new();
    if let Some(top_val) = top_songs_body
        && let Ok(top_root) = unwrap_subsonic_response(top_val)
        && let Some(arr) = top_root
            .get("topSongs")
            .and_then(|t| t.get("song"))
            .and_then(Value::as_array)
    {
        tracks.extend(arr.iter().filter_map(parse_song));
    }
    Ok(CollectionDetail {
        id,
        provider_id: PROVIDER_ID.to_string(),
        kind: CatalogItemKind::Artist,
        title,
        subtitle: Some("Top songs".to_string()),
        cover_url,
        tracks,
    })
}
