//! When the browse cache reaches the disk, and what a change to the user's library forgets.

use providers::browse_cache::{browse_cache_file, BrowseDiskCache};
use providers::{BrowseCategory, BrowseSection};
use std::path::{Path, PathBuf};
use std::time::Duration;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("auralune-browse-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn cache(dir: &Path) -> BrowseDiskCache {
    BrowseDiskCache::new(Some(dir), "jellyfin", "scope".to_string(), true)
}

fn section(id: &str) -> Vec<BrowseSection> {
    vec![BrowseSection {
        id: id.to_string(),
        title: id.to_string(),
        items: Vec::new(),
    }]
}

async fn wait_until(what: &str, done: impl Fn() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("timed out waiting until {what}");
}

#[tokio::test]
async fn changes_made_together_are_written_a_moment_later() {
    let dir = temp_dir("delay");
    let file = browse_cache_file(&dir, "jellyfin");
    let first = cache(&dir);
    first.save_category_sections("genre:Rock", &section("rock"));
    first.save_user_library(&section("library"));
    assert!(!file.exists(), "no caller waits for the disk");

    wait_until("the file is written", || file.exists()).await;
    let reopened = cache(&dir);
    assert!(reopened
        .load_fresh_category_sections("genre:Rock")
        .is_some());
    assert_eq!(reopened.load_fresh_user_library().unwrap()[0].id, "library");

    first.clear();
    wait_until("the file is removed", || !file.exists()).await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_dropped_cache_writes_nothing() {
    let dir = temp_dir("dropped");
    cache(&dir).save_user_library(&section("signed out"));
    tokio::time::sleep(Duration::from_millis(900)).await;
    assert!(!browse_cache_file(&dir, "jellyfin").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn changing_the_library_keeps_genres_and_forgets_shelves() {
    let dir = temp_dir("library");
    let cache = cache(&dir);
    cache.save_categories(&mut [BrowseCategory {
        id: "genre:Rock".to_string(),
        provider_id: "jellyfin".to_string(),
        title: "Rock".to_string(),
        params: None,
        cover_url: None,
        section: None,
        accent_color: None,
    }]);
    cache.save_category_sections("genre:Rock", &section("rock"));
    cache.save_category_sections("__shelf:favorites", &section("favorites"));
    cache.save_user_library(&section("library"));

    cache.invalidate_user_library();

    assert!(cache.load_fresh_user_library().is_none());
    assert!(cache
        .load_fresh_category_sections("__shelf:favorites")
        .is_none());
    assert!(cache.load_fresh_category_sections("genre:Rock").is_some());
    assert_eq!(cache.load_fresh_categories().unwrap().len(), 1);
    let _ = std::fs::remove_dir_all(&dir);
}
