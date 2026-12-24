//! The groups and the A–Z offsets of a page.

use super::*;

impl Database {
    /// The groups on a page (`row_keys`: the group of each row), with totals over all their matches.
    pub(super) async fn page_groups(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        key_sql: &str,
        now_secs: i64,
        row_keys: &[String],
    ) -> Result<Vec<LibraryTrackGroup>, StorageError> {
        // Only the groups on this page. Both halves can use the album index.
        let mut distinct: Vec<&String> = row_keys.iter().collect();
        distinct.dedup();
        let (filter_sql, mut args) = where_sql(q, scope, now_secs);
        let joiner = if filter_sql.is_empty() {
            "WHERE"
        } else {
            "AND"
        };
        let on_page = if q.group_by.as_deref() == Some("album") {
            let ids: Vec<i64> = distinct.iter().filter_map(|key| key.parse().ok()).collect();
            let _ = args.add(json_array(&ids));
            let known = "t.album_id IN (SELECT value FROM json_each(?))";
            if ids.len() == distinct.len() {
                known.to_string()
            } else {
                format!("({known} OR t.album_id IS NULL)")
            }
        } else {
            let _ = args.add(json_array(&distinct));
            format!("{key_sql} IN (SELECT value FROM json_each(?))")
        };
        let sql = format!(
            "SELECT {key_sql} AS group_key, COUNT(*), COALESCE(SUM(t.duration_ms), 0) \
             {} {filter_sql} {joiner} {on_page} GROUP BY group_key;",
            from_sql(&[key_sql, &filter_sql])
        );
        let totals: HashMap<String, (i64, i64)> =
            sqlx::query_as_with::<_, (String, i64, i64), _>(sqlx::AssertSqlSafe(sql), args)
                .fetch_all(&self.pool)
                .await?
                .into_iter()
                .map(|(key, count, duration_ms)| (key, (count, duration_ms)))
                .collect();

        let mut groups: Vec<LibraryTrackGroup> = Vec::new();
        for key in row_keys {
            if let Some(last) = groups.last_mut().filter(|group| group.key == *key) {
                last.page_rows += 1;
                continue;
            }
            let (count, duration_ms) = totals.get(key).copied().unwrap_or_default();
            groups.push(LibraryTrackGroup {
                key: key.clone(),
                track_count: count.max(0) as u64,
                duration_ms,
                page_rows: 1,
            });
        }
        Ok(groups)
    }

    pub(super) async fn compute_letter_offsets(
        &self,
        q: &LibraryTrackQuery,
        scope: &QueryScope,
        col: &str,
        now_secs: i64,
    ) -> Result<Vec<(String, u64)>, StorageError> {
        let (filter_sql, args) = where_sql(q, scope, now_secs);
        let dir_desc = q.sort_order.eq_ignore_ascii_case("desc");
        let sql = format!(
            "SELECT CASE WHEN UPPER(SUBSTR(TRIM(COALESCE({col}, '')), 1, 1)) BETWEEN 'A' AND 'Z' \
             THEN UPPER(SUBSTR(TRIM(COALESCE({col}, '')), 1, 1)) ELSE '#' END AS bucket, \
             COUNT(*) AS cnt \
             {} {filter_sql} \
             GROUP BY bucket;",
            from_sql(&[&filter_sql])
        );
        let rows = sqlx::query_with(sqlx::AssertSqlSafe(sql), args)
            .fetch_all(&self.pool)
            .await?;
        let mut buckets: Vec<(String, u64)> = rows
            .into_iter()
            .map(|r| {
                let bucket: String = r.get("bucket");
                let cnt: i64 = r.get("cnt");
                (bucket, cnt.max(0) as u64)
            })
            .collect();
        buckets.sort_by(|a, b| {
            let ord = u8::from(a.0 == "#")
                .cmp(&u8::from(b.0 == "#"))
                .then_with(|| a.0.cmp(&b.0));
            if dir_desc { ord.reverse() } else { ord }
        });
        let mut offset = 0u64;
        let mut out = Vec::with_capacity(buckets.len());
        for (bucket, cnt) in buckets {
            if cnt > 0 {
                out.push((bucket, offset));
                offset += cnt;
            }
        }
        Ok(out)
    }
}
