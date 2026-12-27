use super::*;
use async_trait::async_trait;
use audio_engine::sync::{LockExt, RwLockExt};
use providers::{
    CatalogItemKind, MusicProvider, ProviderAuthStatus, ProviderCapabilities, ProviderError,
    ProviderRegistry, ResolvedStream, SearchPage,
};
use std::collections::HashMap;
use std::fs;
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

const PROVIDER_ID: &str = "fake";
const JPEG: &[u8] = b"\xFF\xD8\xFFcover";

/// Counts the cover downloads, and how many of them ran at once.
#[derive(Default)]
struct FakeProvider {
    /// What a download gives: bytes and MIME type, or an error.
    cover: Mutex<Option<(Vec<u8>, String)>>,
    fetches: AtomicUsize,
    running: AtomicUsize,
    most_running: AtomicUsize,
}

impl FakeProvider {
    fn offer(&self, bytes: &[u8], mime: &str) {
        *self.cover.lock_safe() = Some((bytes.to_vec(), mime.to_string()));
    }

    fn fetches(&self) -> usize {
        self.fetches.load(Ordering::SeqCst)
    }
}

#[async_trait]
impl MusicProvider for FakeProvider {
    fn id(&self) -> &'static str {
        PROVIDER_ID
    }

    fn display_name(&self) -> &'static str {
        "Fake"
    }

    fn description(&self) -> &'static str {
        "Serves one cover"
    }

    fn capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            supports_guest: true,
            supports_sign_in: false,
            requires_account: false,
            supports_browse: false,
            supports_collections: false,
            supports_user_library: false,
            supports_seek: false,
            auth_kinds: Vec::new(),
        }
    }

    fn auth_status(&self) -> ProviderAuthStatus {
        ProviderAuthStatus::SignedOut
    }

    async fn search(
        &self,
        _query: &str,
        _kind: Option<CatalogItemKind>,
        _limit: usize,
        _cursor: Option<&str>,
    ) -> Result<SearchPage, ProviderError> {
        Ok(SearchPage::default())
    }

    async fn resolve_stream(
        &self,
        _kind: CatalogItemKind,
        _external_id: &str,
    ) -> Result<ResolvedStream, ProviderError> {
        Err(ProviderError::Unsupported("no streams".to_string()))
    }

    async fn fetch_cover_bytes(&self, _cover_id: &str) -> Result<(Vec<u8>, String), ProviderError> {
        self.fetches.fetch_add(1, Ordering::SeqCst);
        let running = self.running.fetch_add(1, Ordering::SeqCst) + 1;
        self.most_running.fetch_max(running, Ordering::SeqCst);
        // Long enough for a second download to start, if nothing holds it back.
        tokio::time::sleep(Duration::from_millis(30)).await;
        self.running.fetch_sub(1, Ordering::SeqCst);
        let cover = self.cover.lock_safe().clone();
        cover.ok_or_else(|| ProviderError::NotFound("no cover".to_string()))
    }
}

/// The app's providers with only [`FakeProvider`], in a data folder removed after the test.
struct Fixture {
    provider: Arc<FakeProvider>,
    providers: ProviderRuntime,
    root: PathBuf,
}

impl Fixture {
    fn new(label: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "auralune-provider-covers-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        let provider = Arc::new(FakeProvider::default());
        let mut registry = ProviderRegistry::new();
        registry.register(provider.clone());
        let providers = ProviderRuntime::new(&HashMap::new(), root.clone());
        *providers.registry.write_safe() = Arc::new(registry);
        providers.mark_ready();
        Self {
            provider,
            providers,
            root,
        }
    }

    fn folder(&self) -> PathBuf {
        provider_covers_dir(&self.root)
    }

    /// The names of the stored covers.
    fn stored(&self) -> Vec<String> {
        let Ok(entries) = fs::read_dir(self.folder()) else {
            return Vec::new();
        };
        let mut names: Vec<String> = entries
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    async fn cover(&self, cover_id: &str) -> Option<PathBuf> {
        resolve_provider_cover_path(&self.providers, PROVIDER_ID, cover_id).await
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

// The locks are shared by the whole process, so every test asks for a cover of its own.

#[tokio::test]
async fn requests_for_one_cover_download_it_once() {
    let fixture = Fixture::new("once");
    fixture.provider.offer(JPEG, "image/jpeg");

    let (first, second, third, fourth) = tokio::join!(
        fixture.cover("once"),
        fixture.cover("once"),
        fixture.cover("once"),
        fixture.cover("once"),
    );

    assert_eq!([&second, &third, &fourth], [&first; 3]);
    let path = first.expect("the cover is stored");
    assert_eq!(fs::read(path).unwrap(), JPEG);
    assert_eq!(fixture.provider.fetches(), 1);
}

#[tokio::test]
async fn a_failed_download_is_tried_again_by_the_next_request() {
    let fixture = Fixture::new("retry");
    assert_eq!(fixture.cover("retry").await, None);
    assert!(fixture.stored().is_empty());

    fixture.provider.offer(JPEG, "image/jpeg");

    assert!(fixture.cover("retry").await.is_some());
    assert_eq!(fixture.provider.fetches(), 2);
}

#[tokio::test]
async fn a_stored_cover_does_not_wait_for_the_providers() {
    let fixture = Fixture::new("not-ready");
    fixture.provider.offer(JPEG, "image/jpeg");
    let stored = fixture.cover("not-ready").await;
    assert!(stored.is_some());

    let starting = ProviderRuntime::new(&HashMap::new(), fixture.root.clone());
    let served = tokio::time::timeout(
        Duration::from_secs(2),
        resolve_provider_cover_path(&starting, PROVIDER_ID, "not-ready"),
    )
    .await
    .expect("no wait for the sign-ins");
    assert_eq!(served, stored);
}

#[tokio::test]
async fn a_cover_up_to_the_size_limit_is_kept_and_one_byte_more_is_refused() {
    let fixture = Fixture::new("size");
    let mut bytes = vec![7; metadata::MAX_COVER_BYTES as usize];
    fixture.provider.offer(&bytes, "image/jpeg");
    let kept = fixture.cover("largest").await.expect("within the limit");
    assert_eq!(fs::metadata(kept).unwrap().len(), metadata::MAX_COVER_BYTES);

    bytes.push(7);
    fixture.provider.offer(&bytes, "image/jpeg");
    assert_eq!(fixture.cover("too-large").await, None);
    assert_eq!(fixture.stored().len(), 1);
}

#[tokio::test]
async fn the_mime_type_picks_the_extension() {
    assert_eq!(cover_extension("image/jpeg"), "jpg");
    assert_eq!(cover_extension("image/png"), "png");
    assert_eq!(cover_extension("image/webp"), "webp");
    assert_eq!(cover_extension("image/gif"), "gif");
    assert_eq!(cover_extension("image/avif"), "avif");
    assert_eq!(cover_extension("image/bmp"), "bmp");
    assert_eq!(cover_extension("image/svg+xml"), "svg");

    let fixture = Fixture::new("mime");
    fixture
        .provider
        .offer(b"cover", "image/png; charset=binary");
    let path = fixture.cover("mime").await.expect("the cover is stored");
    assert_eq!(path.extension().unwrap(), "png");
}

#[tokio::test]
async fn an_uncached_cover_is_not_written_and_runs_one_at_a_time() {
    let fixture = Fixture::new("uncached");
    fixture.provider.offer(b"cover", "image/webp");
    let fetch = || fetch_uncached_provider_cover(&fixture.providers, PROVIDER_ID, "uncached");

    let (first, second, third) = tokio::join!(fetch(), fetch(), fetch());

    let cover = Some((b"cover".to_vec(), "image/webp".to_string()));
    assert_eq!(
        [first, second, third],
        [cover.clone(), cover.clone(), cover]
    );
    assert_eq!(fixture.provider.fetches(), 3);
    assert_eq!(fixture.provider.most_running.load(Ordering::SeqCst), 1);
    assert!(fixture.stored().is_empty());
}

#[test]
fn storing_a_cover_trims_the_oldest_but_keeps_the_new_one() {
    let fixture = Fixture::new("trim");
    let dir = fixture.folder();
    fs::create_dir_all(&dir).unwrap();
    for (name, age_secs) in [("older.jpg", 200), ("newer.jpg", 100)] {
        fs::write(dir.join(name), [0; 10]).unwrap();
        fs::File::options()
            .write(true)
            .open(dir.join(name))
            .and_then(|file| file.set_modified(SystemTime::now() - Duration::from_secs(age_secs)))
            .unwrap();
    }
    let trim_every_time = PruneGate::new(1, Duration::ZERO);

    let added = store_cover(&dir, "added", "image/png", &[1; 10], 20, &trim_every_time);
    assert_eq!(added, Some(dir.join("added.png")));
    assert_eq!(fixture.stored(), ["added.png", "newer.jpg"]);

    // Larger than the whole budget: everything else goes, but it was only just asked for.
    let large = store_cover(&dir, "large", "image/jpeg", &[1; 30], 20, &trim_every_time);
    assert_eq!(large, Some(dir.join("large.jpg")));
    assert_eq!(fixture.stored(), ["large.jpg"]);
}

#[tokio::test]
async fn a_stored_error_message_is_replaced_by_the_cover() {
    let fixture = Fixture::new("broken");
    fixture.provider.offer(b"<svg></svg>", "image/svg+xml");
    let stem = cover_file_stem(PROVIDER_ID, "broken");
    let broken = fixture.folder().join(format!("{stem}.jpg"));
    fs::create_dir_all(fixture.folder()).unwrap();
    fs::write(&broken, br#"{"subsonic-response":{"status":"failed"}}"#).unwrap();

    let cover = fixture.cover("broken").await;

    assert_eq!(cover, Some(fixture.folder().join(format!("{stem}.svg"))));
    assert!(!broken.exists());
    // From now on it is found.
    assert_eq!(fixture.cover("broken").await, cover);
    assert_eq!(fixture.provider.fetches(), 1);
}

#[tokio::test]
async fn a_stored_error_message_goes_even_when_there_is_no_cover() {
    let fixture = Fixture::new("broken-gone");
    let stem = cover_file_stem(PROVIDER_ID, "broken-gone");
    fs::create_dir_all(fixture.folder()).unwrap();
    fs::write(fixture.folder().join(format!("{stem}.jpg")), b"{}").unwrap();

    assert_eq!(fixture.cover("broken-gone").await, None);
    assert!(fixture.stored().is_empty());
}

#[test]
fn stored_youtube_covers_keep_their_names() {
    let hash = format!("{:016x}", fnv64("youtube:abc"));
    assert_eq!(cover_file_stem("youtube", "abc"), hash);
    assert!(cover_file_stem("navidrome", "abc").starts_with("navidrome_"));
}
