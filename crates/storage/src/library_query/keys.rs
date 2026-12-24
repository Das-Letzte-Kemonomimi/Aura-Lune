//! Musical key tags: their Camelot order and spellings.

use super::*;

impl Database {
    /// Maps every distinct `initial_key` string in the library that parses as a Camelot key to its
    /// sortable Camelot position (`1A = 2, 1B = 3 … 12B = 25`), matching frontend `camelotSortValue`.
    pub(super) async fn camelot_key_ranks(&self) -> Result<Vec<(String, i64)>, StorageError> {
        let spellings: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(spellings
            .into_iter()
            .filter_map(|spelling| {
                let parsed = domain::CamelotKey::parse(&spelling)?;
                let rank = i64::from(parsed.number) * 2 + if parsed.minor { 0 } else { 1 };
                Some((spelling, rank))
            })
            .collect())
    }

    /// Every value of the key tag that names the same key as `wanted` (files say `8A`, `Am`, `A minor`…).
    pub(super) async fn key_spellings(&self, wanted: &str) -> Result<Vec<String>, StorageError> {
        let Some(wanted) = domain::CamelotKey::parse(wanted) else {
            return Ok(Vec::new());
        };
        let spellings: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT initial_key FROM tracks WHERE initial_key IS NOT NULL;",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(spellings
            .into_iter()
            .filter(|spelling| domain::CamelotKey::parse(spelling) == Some(wanted))
            .collect())
    }
}
