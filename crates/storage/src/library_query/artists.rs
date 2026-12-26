//! The Artists view: one summary per artist, and the tracks of one artist.

use crate::sql_helpers::HAS_ARTIST;
use crate::{Database, StorageError, TrackRecord};
use domain::album_grouping::UNKNOWN_ALBUM;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// What an artist's card shows. Plays, time and albums count only the artist's own tracks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, FromRow)]
pub struct ArtistSummary {
    /// Empty for the tracks that name no artist.
    pub name: String,
    /// Tracks where the artist is a primary credit.
    pub track_count: i64,
    /// Tracks where the artist is featured or a voice actor.
    pub guest_count: i64,
    pub album_count: i64,
    pub play_count: i64,
    pub duration_ms: i64,
    /// An album with a cover, one of the artist's own if there is any.
    pub cover_album_id: Option<i64>,
}

/// The tracks of one artist, each list by disc and track number.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ArtistTracks {
    pub own: Vec<TrackRecord>,
    /// Tracks where the artist is featured or a voice actor.
    pub guest: Vec<TrackRecord>,
}

const RUNNING_ORDER: &str = "COALESCE(NULLIF(t.disc_no, 0), 1), COALESCE(t.track_no, 0), t.id";

impl Database {
    /// Every artist with totals. A track without credits counts for the artist its tag names.
    pub async fn list_library_artists(&self) -> Result<Vec<ArtistSummary>, StorageError> {
        let artists = sqlx::query_as(
            r#"
            WITH credits(name, track_id, own) AS (
                SELECT ar.name, ta.track_id, ta.role = 'primary'
                FROM track_artists ta JOIN artists ar ON ar.id = ta.artist_id
                UNION ALL
                SELECT TRIM(t.artist), t.id, 1 FROM tracks t
                WHERE NOT EXISTS (SELECT 1 FROM track_artists ta
                                  WHERE ta.track_id = t.id AND ta.role = 'primary')
            )
            SELECT c.name,
                   SUM(c.own) AS track_count,
                   SUM(1 - c.own) AS guest_count,
                   COUNT(DISTINCT CASE WHEN c.own THEN t.album_id END) AS album_count,
                   SUM(CASE WHEN c.own THEN COALESCE(t.play_count, 0) ELSE 0 END) AS play_count,
                   SUM(CASE WHEN c.own THEN t.duration_ms ELSE 0 END) AS duration_ms,
                   COALESCE(MIN(CASE WHEN c.own THEN a.id END), MIN(a.id)) AS cover_album_id
            FROM credits c
            JOIN tracks t ON t.id = c.track_id
            -- The cover of the songs without an album belongs to one of them, not to the artist.
            LEFT JOIN albums a ON a.id = t.album_id AND a.cover_path <> ''
                              AND LOWER(TRIM(a.title)) <> LOWER(?1)
            GROUP BY c.name;
            "#,
        )
        .bind(UNKNOWN_ALBUM)
        .fetch_all(&self.pool)
        .await?;
        Ok(artists)
    }

    /// The tracks of the artist with this [`ArtistSummary::name`].
    pub async fn get_artist_tracks(&self, name: &str) -> Result<ArtistTracks, StorageError> {
        let own_sql =
            format!("SELECT t.* FROM tracks t WHERE {HAS_ARTIST} ORDER BY {RUNNING_ORDER};");
        let own = sqlx::query_as(sqlx::AssertSqlSafe(own_sql))
            .bind(name)
            .bind(name)
            .fetch_all(&self.pool)
            .await?;
        let guest_sql = format!(
            "SELECT t.* FROM tracks t WHERE t.id IN (SELECT ta.track_id FROM artists ar \
             JOIN track_artists ta ON ta.artist_id = ar.id AND ta.role <> 'primary' \
             WHERE ar.name = ?) ORDER BY {RUNNING_ORDER};"
        );
        let guest = sqlx::query_as(sqlx::AssertSqlSafe(guest_sql))
            .bind(name)
            .fetch_all(&self.pool)
            .await?;
        Ok(ArtistTracks { own, guest })
    }
}
