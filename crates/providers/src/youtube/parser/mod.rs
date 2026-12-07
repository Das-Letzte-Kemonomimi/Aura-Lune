//! Pure JSON parsers for YouTube Music InnerTube (`WEB_REMIX` + `WEB` fallback).

mod browse;
mod helpers;
mod search;

pub use browse::{
    parse_category_sections, parse_collection_detail, parse_first_playlist_cover,
    parse_moods_and_genres,
};
pub use search::{
    parse_account_name, parse_player_track_info, parse_search_response, parse_ytdlp_json,
};
