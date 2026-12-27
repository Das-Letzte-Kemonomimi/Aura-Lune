//! Keeps what was cached for one self-hosted server away from the next one: their song and cover
//! ids repeat, and the names of the cached files hold only the id.

use super::*;
use crate::state::ProviderRuntime;
use providers::{CatalogItem, MusicProvider, ProviderRegistry};
use tokio::sync::{RwLock, RwLockReadGuard};

/// Shared by whatever writes to the cache, taken alone to clear it.
static CACHE_USE: RwLock<()> = RwLock::const_new(());

/// The server that a piece of work was started for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerScope {
    provider_id: String,
    origin: String,
}

impl ServerScope {
    pub fn of(provider: &dyn MusicProvider) -> Self {
        Self {
            provider_id: provider.id().to_string(),
            origin: provider.origin_scope(),
        }
    }

    /// The server a provider is connected to now. `None` before the sign-ins have been read.
    pub fn current(providers: &ProviderRuntime, provider_id: &str) -> Option<Self> {
        let registry = providers.registry.read_safe().clone();
        let provider = registry.get(provider_id).ok()?;
        Some(Self::of(provider.as_ref()))
    }

    pub fn provider_id(&self) -> &str {
        &self.provider_id
    }

    pub fn is_current(&self, providers: &ProviderRuntime) -> bool {
        Self::current(providers, &self.provider_id).as_ref() == Some(self)
    }

    /// Call it before writing to the cache, and keep the guard until all is written: the cache is
    /// not cleared meanwhile. `None` when the app has moved on to another server.
    /// Never take a second guard while holding one.
    pub async fn hold(&self, providers: &ProviderRuntime) -> Option<RwLockReadGuard<'static, ()>> {
        let held = CACHE_USE.read().await;
        self.is_current(providers).then_some(held)
    }
}

/// [`ServerScope::hold`] for a list that `asked` gave: without the items of servers that the app has
/// moved on from meanwhile.
pub async fn hold_for_items(
    providers: &ProviderRuntime,
    asked: &ProviderRegistry,
    mut items: Vec<CatalogItem>,
) -> (RwLockReadGuard<'static, ()>, Vec<CatalogItem>) {
    let held = CACHE_USE.read().await;
    items.retain(|item| {
        asked
            .get(&item.provider_id)
            .is_ok_and(|provider| ServerScope::of(provider.as_ref()).is_current(providers))
    });
    (held, items)
}

/// Clears the cache of every provider that `before` had connected to another server than now.
/// Call it after the new registry is in place.
pub async fn forget_replaced_servers(providers: &ProviderRuntime, before: &ProviderRegistry) {
    let replaced: Vec<String> = before
        .all_providers()
        .into_iter()
        .map(|provider| ServerScope::of(provider.as_ref()))
        .filter(|server| !server.is_current(providers))
        .map(|server| server.provider_id)
        .collect();
    if replaced.is_empty() {
        return;
    }

    let _alone = CACHE_USE.write().await;
    let is_replaced = |uri: &str| {
        parse_logical_uri(uri).is_some_and(|(provider_id, _, _)| replaced.contains(&provider_id))
    };
    providers
        .track_meta
        .write_safe()
        .retain(|uri, _| !is_replaced(uri));
    providers
        .covers
        .write_safe()
        .retain(|uri, _| !is_replaced(uri));

    let data_dir = providers.data_dir.clone();
    let _ = tokio::task::spawn_blocking(move || {
        for provider_id in replaced {
            remove_server_files(&data_dir, &provider_id);
        }
    })
    .await;
}

/// Removes the cached songs, their details and the covers of a self-hosted provider. Blocking.
fn remove_server_files(data_dir: &Path, provider_id: &str) {
    let prefix = server_file_name(provider_id, "");
    let folders = [
        remote_audio_cache_dir(data_dir),
        crate::media_protocol::provider_covers_dir(data_dir),
    ];
    for entry in folders
        .iter()
        .filter_map(|folder| std::fs::read_dir(folder).ok())
        .flat_map(|entries| entries.flatten())
    {
        let is_of_provider = entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with(&prefix));
        if is_of_provider && let Err(e) = std::fs::remove_file(entry.path()) {
            tracing::warn!("Could not remove a cached file of the previous server: {e}");
        }
    }
}

#[cfg(test)]
#[path = "server_scope_test.rs"]
mod tests;
