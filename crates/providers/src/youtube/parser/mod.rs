//! Pure JSON parsers for YouTube Music InnerTube (`WEB_REMIX` + `WEB` fallback).

mod browse;
mod helpers;
mod search;
mod suggest;

pub use browse::{
    PlaylistPage, parse_category_sections, parse_collection_detail, parse_first_playlist_cover,
    parse_moods_and_genres, parse_playlist_continuation_token, parse_playlist_page,
};
pub use helpers::{PROVIDER_ID, square_art_url};
pub use search::{
    parse_account_name, parse_player_track_info, parse_search_continuation_token,
    parse_search_page, parse_search_response,
};
pub use suggest::parse_search_suggestions;
