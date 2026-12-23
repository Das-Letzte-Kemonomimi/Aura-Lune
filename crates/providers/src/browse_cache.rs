//! Persistent on-disk browse, category-cover, and user-library cache for music providers.
//!
//! Stores per-provider JSON snapshots under `<provider_data_dir>/cache/browse_<provider>.json`,
//! scoped by account/server identity so credential changes automatically isolate cached entries.

use crate::model::{BrowseCategory, BrowseSection};
use crate::shared::now_epoch_ms;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock};
use std::time::Duration;

const BROWSE_CACHE_VERSION: u32 = 1;
const MAX_CACHED_CATEGORY_SECTIONS: usize = 24;
/// Opening a page saves several things in a row; they are written to disk together.
const WRITE_DELAY: Duration = Duration::from_millis(500);
/// Sections of the shelves (latest, favorites, top rated…), which show the user's own state.
const SHELF_KEY_PREFIX: &str = "__shelf:";

pub const CATEGORY_BROWSE_TTL_MS: u64 = 24 * 60 * 60 * 1000;
pub const CATEGORY_DETAIL_TTL_MS: u64 = 6 * 60 * 60 * 1000;
pub const USER_LIBRARY_TTL_MS: u64 = 15 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedCoverEntry {
    url: String,
    fetched_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedSectionsEntry {
    sections: Vec<BrowseSection>,
    fetched_at_ms: u64,
    last_used_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PersistedBrowseCache {
    version: u32,
    scope_hash: String,
    #[serde(default)]
    categories_fetched_at_ms: u64,
    #[serde(default)]
    categories: Vec<BrowseCategory>,
    #[serde(default)]
    category_covers: HashMap<String, CachedCoverEntry>,
    #[serde(default)]
    category_sections: HashMap<String, CachedSectionsEntry>,
    #[serde(default)]
    user_library: Option<CachedSectionsEntry>,
}

impl PersistedBrowseCache {
    fn empty(scope_hash: String) -> Self {
        Self {
            version: BROWSE_CACHE_VERSION,
            scope_hash,
            ..Default::default()
        }
    }

    fn holds_nothing(&self) -> bool {
        self.categories.is_empty()
            && self.category_covers.is_empty()
            && self.category_sections.is_empty()
            && self.user_library.is_none()
    }
}

/// Computes a deterministic 64-bit FNV-1a scope fingerprint (e.g. server URL + username).
pub fn compute_scope_hash(parts: &[&str]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for part in parts {
        for &b in part.trim().as_bytes() {
            hash ^= u64::from(b);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

pub fn browse_cache_file(cache_dir: &Path, provider_id: &str) -> PathBuf {
    cache_dir.join(format!("browse_{provider_id}.json"))
}

fn is_fresh(fetched_at_ms: u64, ttl_ms: u64, now_ms: u64) -> bool {
    fetched_at_ms > 0 && now_ms.saturating_sub(fetched_at_ms) < ttl_ms
}

fn read_cache_file(path: &Path, expected_scope: &str) -> PersistedBrowseCache {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<PersistedBrowseCache>(&raw).ok())
        .filter(|c| c.version == BROWSE_CACHE_VERSION && c.scope_hash == expected_scope)
        .unwrap_or_else(|| PersistedBrowseCache::empty(expected_scope.to_string()))
}

fn write_cache_file_atomically(path: &Path, cache: &PersistedBrowseCache) {
    let Some(parent) = path.parent() else {
        return;
    };
    if std::fs::create_dir_all(parent).is_err() {
        return;
    }
    let Ok(json) = serde_json::to_string(cache) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, json).is_ok() {
        let _ = std::fs::rename(&tmp, path);
    }
}

/// Thread-safe persistent browse cache per provider instance.
///
/// Reads and changes happen in memory. The file follows a moment later on a blocking thread, so
/// no caller waits for the disk.
pub struct ProviderBrowseCache {
    enabled: bool,
    /// Category covers seen in this session, kept even when the cache is turned off.
    pub(crate) session_covers: RwLock<HashMap<String, String>>,
    store: Arc<Store>,
}

struct Store {
    file_path: Option<PathBuf>,
    inner: Mutex<PersistedBrowseCache>,
    write_pending: AtomicBool,
    /// Held while the file is written, so an older state never lands after a newer one.
    writing: Mutex<()>,
}

impl Store {
    fn lock_inner(&self) -> MutexGuard<'_, PersistedBrowseCache> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Brings the file up to date with the memory. Blocking.
    fn flush(&self) {
        let Some(path) = self.file_path.as_deref() else {
            return;
        };
        let _writing = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        let snapshot = self.lock_inner().clone();
        if snapshot.holds_nothing() {
            let _ = std::fs::remove_file(path);
        } else {
            write_cache_file_atomically(path, &snapshot);
        }
    }

    /// Writes the file after [`WRITE_DELAY`], together with whatever changes until then. A cache
    /// dropped before that (its account was signed out or its settings changed) is not written.
    fn schedule_flush(self: &Arc<Self>) {
        if self.file_path.is_none() {
            return;
        }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else {
            self.flush();
            return;
        };
        if self.write_pending.swap(true, Ordering::AcqRel) {
            return;
        }
        let store = Arc::downgrade(self);
        runtime.spawn(async move {
            tokio::time::sleep(WRITE_DELAY).await;
            let Some(store) = store.upgrade() else {
                return;
            };
            // Cleared before the snapshot: a later change schedules its own write.
            store.write_pending.store(false, Ordering::Release);
            let _ = tokio::task::spawn_blocking(move || store.flush()).await;
        });
    }
}

impl ProviderBrowseCache {
    pub fn new(
        cache_dir: Option<&Path>,
        provider_id: &str,
        scope_hash: String,
        enabled: bool,
    ) -> Self {
        let file_path = cache_dir.map(|dir| browse_cache_file(dir, provider_id));
        let initial = match file_path.as_deref().filter(|_| enabled) {
            Some(path) => read_cache_file(path, &scope_hash),
            None => PersistedBrowseCache::empty(scope_hash),
        };
        Self {
            enabled,
            session_covers: RwLock::default(),
            store: Arc::new(Store {
                file_path,
                inner: Mutex::new(initial),
                write_pending: AtomicBool::new(false),
                writing: Mutex::new(()),
            }),
        }
    }

    fn lock_inner(&self) -> MutexGuard<'_, PersistedBrowseCache> {
        self.store.lock_inner()
    }

    pub fn load_fresh_categories(&self) -> Option<Vec<BrowseCategory>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let guard = self.lock_inner();
        if guard.categories.is_empty()
            || !is_fresh(guard.categories_fetched_at_ms, CATEGORY_BROWSE_TTL_MS, now)
        {
            return None;
        }
        let mut out = guard.categories.clone();
        for cat in &mut out {
            if cat.cover_url.is_none() {
                if let Some(entry) = guard.category_covers.get(&cat.id) {
                    if is_fresh(entry.fetched_at_ms, CATEGORY_BROWSE_TTL_MS, now) {
                        cat.cover_url = Some(entry.url.clone());
                    }
                }
            }
        }
        Some(out)
    }

    pub fn save_categories(&self, categories: &mut [BrowseCategory]) {
        if !self.enabled {
            return;
        }
        let now = now_epoch_ms();
        let mut guard = self.lock_inner();
        for cat in categories.iter_mut() {
            if let Some(ref url) = cat.cover_url {
                if !url.is_empty() {
                    guard.category_covers.insert(
                        cat.id.clone(),
                        CachedCoverEntry {
                            url: url.clone(),
                            fetched_at_ms: now,
                        },
                    );
                }
            } else if let Some(entry) = guard.category_covers.get(&cat.id) {
                if is_fresh(entry.fetched_at_ms, CATEGORY_BROWSE_TTL_MS, now) {
                    cat.cover_url = Some(entry.url.clone());
                }
            }
        }
        guard.categories = categories.to_vec();
        guard.categories_fetched_at_ms = now;
        drop(guard);
        self.store.schedule_flush();
    }

    pub fn get_fresh_cover_map(&self) -> HashMap<String, String> {
        if !self.enabled {
            return HashMap::new();
        }
        let now = now_epoch_ms();
        let guard = self.lock_inner();
        guard
            .category_covers
            .iter()
            .filter(|(_, v)| {
                is_fresh(v.fetched_at_ms, CATEGORY_BROWSE_TTL_MS, now) && !v.url.is_empty()
            })
            .map(|(k, v)| (k.clone(), v.url.clone()))
            .collect()
    }

    pub fn save_category_covers(&self, covers: &HashMap<String, String>) {
        if !self.enabled || covers.is_empty() {
            return;
        }
        let now = now_epoch_ms();
        let mut guard = self.lock_inner();
        let mut changed = false;
        for (cat_id, url) in covers {
            if url.is_empty() {
                continue;
            }
            let same_and_fresh = guard.category_covers.get(cat_id).is_some_and(|existing| {
                existing.url == *url
                    && is_fresh(existing.fetched_at_ms, CATEGORY_BROWSE_TTL_MS, now)
            });
            if !same_and_fresh {
                guard.category_covers.insert(
                    cat_id.clone(),
                    CachedCoverEntry {
                        url: url.clone(),
                        fetched_at_ms: now,
                    },
                );
                changed = true;
            }
        }
        if changed {
            for cat in &mut guard.categories {
                if let Some(url) = covers.get(&cat.id) {
                    if !url.is_empty() {
                        cat.cover_url = Some(url.clone());
                    }
                }
            }
            drop(guard);
            self.store.schedule_flush();
        }
    }

    pub fn load_fresh_category_sections(&self, category_key: &str) -> Option<Vec<BrowseSection>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let mut guard = self.lock_inner();
        let entry = guard.category_sections.get_mut(category_key)?;
        if !is_fresh(entry.fetched_at_ms, CATEGORY_DETAIL_TTL_MS, now) {
            return None;
        }
        entry.last_used_ms = now;
        Some(entry.sections.clone())
    }

    pub fn save_category_sections(&self, category_key: &str, sections: &[BrowseSection]) {
        if !self.enabled || sections.is_empty() {
            return;
        }
        let now = now_epoch_ms();
        let mut guard = self.lock_inner();
        if guard.category_sections.len() >= MAX_CACHED_CATEGORY_SECTIONS
            && !guard.category_sections.contains_key(category_key)
        {
            if let Some(oldest_key) = guard
                .category_sections
                .iter()
                .min_by_key(|(_, v)| v.last_used_ms)
                .map(|(k, _)| k.clone())
            {
                guard.category_sections.remove(&oldest_key);
            }
        }
        guard.category_sections.insert(
            category_key.to_string(),
            CachedSectionsEntry {
                sections: sections.to_vec(),
                fetched_at_ms: now,
                last_used_ms: now,
            },
        );
        drop(guard);
        self.store.schedule_flush();
    }

    pub fn load_fresh_user_library(&self) -> Option<Vec<BrowseSection>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let guard = self.lock_inner();
        let entry = guard.user_library.as_ref()?;
        if !is_fresh(entry.fetched_at_ms, USER_LIBRARY_TTL_MS, now) {
            return None;
        }
        Some(entry.sections.clone())
    }

    pub fn save_user_library(&self, sections: &[BrowseSection]) {
        if !self.enabled {
            return;
        }
        let now = now_epoch_ms();
        let mut guard = self.lock_inner();
        guard.user_library = Some(CachedSectionsEntry {
            sections: sections.to_vec(),
            fetched_at_ms: now,
            last_used_ms: now,
        });
        drop(guard);
        self.store.schedule_flush();
    }

    /// Forgets what the user's favorites, ratings and playlists change: their library and the
    /// shelves. Genres and covers stay.
    pub fn invalidate_user_library(&self) {
        {
            let mut guard = self.lock_inner();
            let before = guard.category_sections.len();
            guard
                .category_sections
                .retain(|key, _| !key.starts_with(SHELF_KEY_PREFIX));
            let shelves_left = guard.category_sections.len() == before;
            if guard.user_library.take().is_none() && shelves_left {
                return;
            }
        }
        self.store.schedule_flush();
    }

    /// Empties the cache and removes its file right away.
    pub fn clear(&self) {
        self.session_covers
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
        {
            let mut guard = self.lock_inner();
            *guard = PersistedBrowseCache::empty(guard.scope_hash.clone());
        }
        let store = Arc::clone(&self.store);
        match tokio::runtime::Handle::try_current() {
            Ok(runtime) => {
                runtime.spawn_blocking(move || store.flush());
            }
            Err(_) => store.flush(),
        }
    }
}
