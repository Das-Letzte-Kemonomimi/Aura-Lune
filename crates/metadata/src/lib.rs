//! MusicBrainz and Cover Art Archive metadata integration.
//!
//! Per ADR 0007 and AGENTS.md:
//! - releases are identified by MBID,
//! - an explicit User-Agent with the version and project address (`http::USER_AGENT`),
//! - request rate limiting (1 req/s to the MusicBrainz server),
//! - release candidates are returned for confirmation when the match is ambiguous,
//! - covers are downloaded from Cover Art Archive and cached locally.

#![cfg_attr(
    not(test),
    warn(clippy::unwrap_used, clippy::expect_used, clippy::panic)
)]

pub mod acoustid;
pub mod autoeq;
pub mod cover_archive;
pub mod cover_io;
pub mod cover_query;
pub mod error;
pub mod fs_util;
pub mod http;
pub mod lastfm;
pub mod listenbrainz;
pub mod lyrics;
pub mod musicbrainz;
mod musicbrainz_credits;
pub mod net_guard;
pub mod single_flight;
pub mod text;

pub use acoustid::*;
pub use cover_archive::*;
pub use cover_io::MAX_COVER_BYTES;
pub use cover_query::{
    AUTO_ACCEPT_SCORE, AlbumLookupContext, BACKGROUND_AUTO_ACCEPT_SCORE, CLOSEST_ACCEPT_SCORE,
    CandidateContext,
};
pub use error::{MetadataError, ScrobbleError};
pub use lastfm::*;
pub use listenbrainz::*;
pub use lyrics::*;
pub use musicbrainz::*;
pub use musicbrainz_credits::parse_recording;
pub use text::*;
