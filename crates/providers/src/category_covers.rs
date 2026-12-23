//! Covers of the browse categories: remembered for the session, kept on disk between them, and
//! fetched a few at a time.

use crate::browse_cache::ProviderBrowseCache;
use crate::model::BrowseCategory;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, PoisonError};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;

impl ProviderBrowseCache {
    /// Covers known without asking the server. Those of this session win over the file's.
    fn known_covers(&self) -> HashMap<String, String> {
        let mut known = self.get_fresh_cover_map();
        let session = self
            .session_covers
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        known.extend(session.iter().map(|(id, url)| (id.clone(), url.clone())));
        known
    }

    /// Fills in the covers that are missing in `categories` and already known.
    pub fn fill_category_covers(&self, categories: &mut [BrowseCategory]) {
        let known = self.known_covers();
        for category in categories {
            if category.cover_url.as_ref().is_none_or(String::is_empty) {
                if let Some(url) = known.get(&category.id) {
                    category.cover_url = Some(url.clone());
                }
            }
        }
    }

    /// Covers of `categories` by id. Unknown ones are fetched with `fetch_one`, at most
    /// `concurrency` at a time.
    pub async fn resolve_category_covers<F, Fut>(
        &self,
        categories: &[BrowseCategory],
        concurrency: usize,
        fetch_one: F,
    ) -> HashMap<String, String>
    where
        F: Fn(BrowseCategory) -> Fut,
        Fut: Future<Output = Option<String>> + Send + 'static,
    {
        let mut categories = categories.to_vec();
        self.fill_category_covers(&mut categories);

        let mut covers = HashMap::new();
        let permits = Arc::new(Semaphore::new(concurrency.max(1)));
        let mut fetches = JoinSet::new();
        for category in categories {
            let id = category.id.clone();
            if let Some(url) = category.cover_url.as_ref().filter(|url| !url.is_empty()) {
                covers.insert(id, url.clone());
                continue;
            }
            let permits = Arc::clone(&permits);
            let fetch = fetch_one(category);
            fetches.spawn(async move {
                let _permit = permits.acquire_owned().await.ok()?;
                Some((id, fetch.await?))
            });
        }
        let nothing_to_fetch = fetches.is_empty();
        while let Some(fetched) = fetches.join_next().await {
            covers.extend(fetched.ok().flatten());
        }

        self.session_covers
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .extend(covers.iter().map(|(id, url)| (id.clone(), url.clone())));
        if !nothing_to_fetch {
            self.save_category_covers(&covers);
        }
        covers
    }
}
