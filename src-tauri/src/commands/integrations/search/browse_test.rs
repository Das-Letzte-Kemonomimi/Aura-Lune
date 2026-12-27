use super::*;
use async_trait::async_trait;
use audio_engine::sync::LockExt;
use providers::{ProviderAuthStatus, ProviderCapabilities, SearchPage};
use std::sync::Mutex;

/// What the fake source does when asked for suggestions.
enum Answer {
    Given(Vec<&'static str>),
    Failed,
    Never,
}

struct FakeProvider {
    answer: Answer,
    asked: Mutex<Vec<String>>,
}

impl FakeProvider {
    fn new(answer: Answer) -> Self {
        Self {
            answer,
            asked: Mutex::new(Vec::new()),
        }
    }

    async fn ask(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        suggestions_within(self, query, Duration::from_millis(50)).await
    }

    fn asked(&self) -> Vec<String> {
        self.asked.lock_safe().clone()
    }
}

#[async_trait]
impl MusicProvider for FakeProvider {
    fn id(&self) -> &'static str {
        "fake"
    }

    fn display_name(&self) -> &'static str {
        "Fake"
    }

    fn description(&self) -> &'static str {
        "Only suggests"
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

    async fn suggest(&self, query: &str) -> Result<Vec<String>, ProviderError> {
        self.asked.lock_safe().push(query.to_string());
        match &self.answer {
            Answer::Given(texts) => Ok(texts.iter().map(ToString::to_string).collect()),
            Answer::Failed => Err(ProviderError::Network("offline".to_string())),
            Answer::Never => std::future::pending().await,
        }
    }
}

#[tokio::test]
async fn the_provider_is_asked_for_the_trimmed_query() {
    let provider = FakeProvider::new(Answer::Given(vec!["daft punk"]));
    assert_eq!(provider.ask("  daft p ").await.unwrap(), ["daft punk"]);
    assert_eq!(provider.asked(), ["daft p"]);
}

#[tokio::test]
async fn nothing_typed_and_a_pasted_text_are_not_sent() {
    let provider = FakeProvider::new(Answer::Given(vec!["daft punk"]));
    assert!(provider.ask("   ").await.unwrap().is_empty());
    let pasted = "ą".repeat(MAX_SUGGEST_QUERY_CHARS + 1);
    assert!(provider.ask(&pasted).await.unwrap().is_empty());
    assert!(provider.asked().is_empty());

    // The limit counts characters, not bytes.
    let longest = "ą".repeat(MAX_SUGGEST_QUERY_CHARS);
    assert!(!provider.ask(&longest).await.unwrap().is_empty());
}

#[tokio::test]
async fn a_source_that_is_too_slow_gives_no_suggestions() {
    let provider = FakeProvider::new(Answer::Never);
    assert!(provider.ask("daft").await.unwrap().is_empty());
    assert_eq!(provider.asked(), ["daft"]);
}

#[tokio::test]
async fn a_failing_source_is_an_error() {
    let provider = FakeProvider::new(Answer::Failed);
    assert!(matches!(
        provider.ask("daft").await,
        Err(ProviderError::Network(_))
    ));
}

fn listed(
    provider_id: &str,
    title: &str,
    artist: Option<&str>,
    album: Option<&str>,
) -> CatalogItem {
    CatalogItem {
        id: "1234".to_string(),
        provider_id: provider_id.to_string(),
        kind: CatalogItemKind::Track,
        title: title.to_string(),
        subtitle: artist.map(str::to_string),
        album: album.map(str::to_string),
        duration_ms: None,
        cover_url: None,
        explicit: false,
        browse_params: None,
    }
}

/// Title, artist and album after `item` was listed for a track stored as "Old" by "Someone".
fn names_after(item: &CatalogItem) -> [Option<String>; 3] {
    let mut title = Some("Old".to_string());
    let mut artist = Some("Someone".to_string());
    let mut album = None;
    take_listed_names(item, &mut title, &mut artist, &mut album);
    [title, artist, album]
}

#[test]
fn names_corrected_on_the_server_replace_the_stored_ones() {
    let some = |name: &str| Some(name.to_string());
    for provider_id in ["navidrome", "jellyfin"] {
        let item = listed(provider_id, "New", Some("Band"), Some("Album"));
        assert_eq!(
            names_after(&item),
            [some("New"), some("Band"), some("Album")]
        );
        // A listing without a name says nothing about it.
        let item = listed(provider_id, " ", None, Some(""));
        assert_eq!(names_after(&item), [some("Old"), some("Someone"), None]);
    }
}

#[test]
fn a_youtube_listing_only_fills_gaps() {
    let some = |name: &str| Some(name.to_string());
    let item = listed("youtube", "New", Some("Band"), Some("Album"));
    assert_eq!(
        names_after(&item),
        [some("Old"), some("Someone"), some("Album")]
    );
}
