//! Album and artist reconciliation: regroups albums split per singer and unifies artist credits.
//!
//! Reads happen outside write transactions, pure grouping/parsing runs in `spawn_blocking`, and
//! `reconcile_albums` opens a write transaction only when at least one album or track actually
//! needs to change.

mod albums;
mod artists;

use crate::sql_helpers::{SQLITE_IN_CHUNK, in_placeholders, prune_empty_album_conn};
use crate::{Database, StorageError};
use domain::album_grouping::{
    album_dir_key, album_title_key, primary_artist_entry, resolve_album_artist,
};
use domain::artist_credit::{
    artist_match_key, parse_artist_credits, pick_display_name, primary_artist_name,
};
use serde::{Deserialize, Serialize};
use sqlx::{Row, SqliteConnection};
use std::collections::{BTreeMap, HashMap, HashSet};

pub use artists::*;
