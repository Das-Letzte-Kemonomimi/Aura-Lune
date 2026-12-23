use auralune_desktop::state::{ProviderRuntime, SettingsCache};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

#[tokio::test]
async fn requests_wait_until_the_providers_are_ready() {
    let providers = Arc::new(ProviderRuntime::new(&HashMap::new(), "data".into()));
    let waiting = tokio::spawn({
        let providers = providers.clone();
        async move { providers.wait_ready().await }
    });
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert!(!waiting.is_finished());

    providers.mark_ready();
    tokio::time::timeout(Duration::from_secs(1), waiting)
        .await
        .expect("the waiting request goes on")
        .expect("no panic");
    // Later requests do not wait at all.
    tokio::time::timeout(Duration::from_millis(100), providers.wait_ready())
        .await
        .expect("ready stays ready");
}

#[test]
fn mirrored_settings_are_on_unless_switched_off() {
    let defaults = SettingsCache::from_settings(&HashMap::new());
    assert!(defaults.close_to_tray.load(Ordering::Relaxed));
    assert!(defaults.autoplay.load(Ordering::Relaxed));
    assert_eq!(*defaults.icon_style.read().unwrap(), "lineout");

    let saved = SettingsCache::from_settings(&HashMap::from([
        ("close_to_tray".to_string(), "false".to_string()),
        ("app_icon_style".to_string(), "classic".to_string()),
    ]));
    assert!(!saved.close_to_tray.load(Ordering::Relaxed));
    assert!(saved.listening_history.load(Ordering::Relaxed));
    assert_eq!(*saved.icon_style.read().unwrap(), "classic");
}
