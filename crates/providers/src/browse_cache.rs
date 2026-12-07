//! Persistent on-disk browse, category-cover, and user-library cache for music providers.
//!
//! Stores per-provider JSON snapshots under `<provider_data_dir>/cache/browse_<provider>.json`,
//! scoped by account/server identity so credential changes automatically isolate cached entries.

use crate::model::{BrowseCategory, BrowseSection};
use crate::shared::now_epoch_ms;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const BROWSE_CACHE_VERSION: u32 = 1;
const MAX_CACHED_CATEGORY_SECTIONS: usize = 24;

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
    let Ok(raw) = std::fs::read_to_string(path) else {
        return PersistedBrowseCache {
            version: BROWSE_CACHE_VERSION,
            scope_hash: expected_scope.to_string(),
            ..Default::default()
        };
    };
    let Ok(parsed) = serde_json::from_str::<PersistedBrowseCache>(&raw) else {
        return PersistedBrowseCache {
            version: BROWSE_CACHE_VERSION,
            scope_hash: expected_scope.to_string(),
            ..Default::default()
        };
    };
    if parsed.version != BROWSE_CACHE_VERSION || parsed.scope_hash != expected_scope {
        return PersistedBrowseCache {
            version: BROWSE_CACHE_VERSION,
            scope_hash: expected_scope.to_string(),
            ..Default::default()
        };
    }
    parsed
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
pub struct BrowseDiskCache {
    file_path: Option<PathBuf>,
    enabled: bool,
    inner: Mutex<PersistedBrowseCache>,
}

impl BrowseDiskCache {
    pub fn new(
        cache_dir: Option<&Path>,
        provider_id: &str,
        scope_hash: String,
        enabled: bool,
    ) -> Self {
        let file_path = cache_dir.map(|dir| browse_cache_file(dir, provider_id));
        let initial = if enabled {
            file_path
                .as_deref()
                .map(|p| read_cache_file(p, &scope_hash))
                .unwrap_or_else(|| PersistedBrowseCache {
                    version: BROWSE_CACHE_VERSION,
                    scope_hash: scope_hash.clone(),
                    ..Default::default()
                })
        } else {
            PersistedBrowseCache {
                version: BROWSE_CACHE_VERSION,
                scope_hash,
                ..Default::default()
            }
        };
        Self {
            file_path,
            enabled,
            inner: Mutex::new(initial),
        }
    }

    pub fn load_fresh_categories(&self) -> Option<Vec<BrowseCategory>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let guard = self.inner.lock().ok()?;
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
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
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
        if let Some(ref path) = self.file_path {
            write_cache_file_atomically(path, &guard);
        }
    }

    pub fn get_fresh_cover_map(&self) -> HashMap<String, String> {
        if !self.enabled {
            return HashMap::new();
        }
        let now = now_epoch_ms();
        let Ok(guard) = self.inner.lock() else {
            return HashMap::new();
        };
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
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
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
            if let Some(ref path) = self.file_path {
                write_cache_file_atomically(path, &guard);
            }
        }
    }

    pub fn load_fresh_category_sections(&self, category_key: &str) -> Option<Vec<BrowseSection>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let mut guard = self.inner.lock().ok()?;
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
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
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
        if let Some(ref path) = self.file_path {
            write_cache_file_atomically(path, &guard);
        }
    }

    pub fn load_fresh_user_library(&self) -> Option<Vec<BrowseSection>> {
        if !self.enabled {
            return None;
        }
        let now = now_epoch_ms();
        let guard = self.inner.lock().ok()?;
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
        let Ok(mut guard) = self.inner.lock() else {
            return;
        };
        guard.user_library = Some(CachedSectionsEntry {
            sections: sections.to_vec(),
            fetched_at_ms: now,
            last_used_ms: now,
        });
        if let Some(ref path) = self.file_path {
            write_cache_file_atomically(path, &guard);
        }
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            let scope = guard.scope_hash.clone();
            *guard = PersistedBrowseCache {
                version: BROWSE_CACHE_VERSION,
                scope_hash: scope,
                ..Default::default()
            };
        }
        if let Some(ref path) = self.file_path {
            let _ = std::fs::remove_file(path);
        }
    }
}
