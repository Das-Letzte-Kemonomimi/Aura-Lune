//! The ids of a whole list, for actions that need its order but not its tracks.

use super::builder::*;
use super::ranking::has_own_ranking;
use super::*;

impl Database {
    /// The ids of every match, in the order of the pages. The page of the query is ignored.
    pub async fn query_library_track_ids(
        &self,
        q: &LibraryTrackQuery,
    ) -> Result<Vec<i64>, StorageError> {
        let now_secs = unix_now_secs();
        let scope = self.resolve_scope(q, now_secs).await?;
        if has_own_ranking(q, &scope) {
            return Ok(self.ranked_tracks(q, &scope, now_secs).await?.ids);
        }
        let (order_sql, _) = order_by_sql(q, &scope);
        self.track_ids(q, &scope, now_secs, &order_sql, None).await
    }

    /// Up to `limit` random matches.
    pub async fn sample_library_track_ids(
        &self,
        q: &LibraryTrackQuery,
        limit: u32,
    ) -> Result<Vec<i64>, StorageError> {
        let now_secs = unix_now_secs();
        let scope = self.resolve_scope(q, now_secs).await?;
        self.track_ids(q, &scope, now_secs, "RANDOM()", Some(limit))
            .await
    }

    /// Place of a track in the whole list, counted from 0. `None` when the list leaves it out.
    pub async fn find_library_track_index(
        &self,
        q: &LibraryTrackQuery,
        track_id: i64,
    ) -> Result<Option<u64>, StorageError> {
        let ids = self.query_library_track_ids(q).await?;
        Ok(ids
            .iter()
            .position(|id| *id == track_id)
            .map(|index| index as u64))
    }

    async fn track_ids(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        now_secs: i64,
        order_sql: &str,
        limit: Option<u32>,
    ) -> Result<Vec<i64>, StorageError> {
        let (filter_sql, mut args) = where_sql(q, scope, now_secs);
        let limit_sql = match limit {
            Some(limit) => {
                let _ = args.add(i64::from(limit));
                " LIMIT ?"
            }
            None => "",
        };
        let sql = format!(
            "SELECT t.id {} {filter_sql} ORDER BY {order_sql}{limit_sql};",
            from_sql(&[&filter_sql, order_sql])
        );
        let ids = sqlx::query_scalar_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;
        Ok(ids)
    }
}
