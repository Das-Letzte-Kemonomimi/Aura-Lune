//! Signing in to and out of the providers: secrets, YouTube cookies and the Jellyfin device id.

use super::maintenance_test::DataDir;
use auralune_desktop::commands::integrations::search::auth::{
    authenticate_jellyfin, forget_provider_sign_in,
};
use auralune_desktop::commands::integrations::search::resolution::PlayingUri;
use auralune_desktop::commands::integrations::search::secrets::{
    hydrate_and_migrate_provider_secrets, private_secrets_file, store_provider_secret_with_store,
};
use auralune_desktop::commands::integrations::search::youtube_cookies::{
    self, CookieCopy, remove_leftover_copies,
};
use auralune_desktop::commands::integrations::{
    JELLYFIN_DEVICE_ID_KEY, JELLYFIN_TOKEN_KEY, NAVIDROME_PASS_KEY, NAVIDROME_URL_KEY,
    YOUTUBE_ACCOUNT_LABEL_KEY, YOUTUBE_COOKIE_KEY, build_provider_registry, youtube_cookies_file,
};
use auralune_desktop::platform::secrets::{NoopSecretStore, SecretStore};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use storage::Database;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// A keyring that takes and removes nothing while it is `locked`, but can still be read.
#[derive(Default)]
struct FakeKeyring {
    secrets: Mutex<HashMap<String, String>>,
    locked: AtomicBool,
    writes: AtomicUsize,
}

impl FakeKeyring {
    fn leaked() -> &'static Self {
        Box::leak(Box::default())
    }

    fn lock(&self, locked: bool) {
        self.locked.store(locked, Ordering::Relaxed);
    }
}

impl SecretStore for FakeKeyring {
    fn get(&self, key: &str) -> Option<String> {
        self.secrets.lock().unwrap().get(key).cloned()
    }

    fn set(&self, key: &str, value: &str) -> bool {
        self.writes.fetch_add(1, Ordering::Relaxed);
        if self.locked.load(Ordering::Relaxed) {
            return false;
        }
        let mut secrets = self.secrets.lock().unwrap();
        secrets.insert(key.to_string(), value.to_string());
        true
    }

    fn delete(&self, key: &str) -> bool {
        if self.locked.load(Ordering::Relaxed) {
            return false;
        }
        self.secrets.lock().unwrap().remove(key);
        true
    }
}

async fn load(
    store: &'static dyn SecretStore,
    db: &Database,
    dir: &Path,
    key: &str,
) -> Option<String> {
    let mut settings = db.list_app_settings().await.unwrap();
    hydrate_and_migrate_provider_secrets(store, db, dir, &mut settings, &[key]).await;
    settings.remove(key).filter(|value| !value.is_empty())
}

const COOKIE: &str = "SAPISID=first; SID=s1";

/// Loads the providers as signed in to YouTube and returns the cookie file.
fn sign_in(dir: &Path) -> PathBuf {
    let settings = HashMap::from([(YOUTUBE_COOKIE_KEY.to_string(), COOKIE.to_string())]);
    build_provider_registry(&settings, dir, None, PlayingUri::default());
    youtube_cookies_file(dir)
}

fn copies_left(cookies: &Path) -> usize {
    std::fs::read_dir(cookies.with_file_name("yt-dlp-runs")).map_or(0, Iterator::count)
}

#[tokio::test]
async fn a_refused_sign_out_keeps_the_sign_in_and_can_be_repeated() {
    let dir = DataDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let keyring = FakeKeyring::leaked();
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "old").unwrap();
    keyring.lock(true);
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "new").unwrap();
    db.set_app_setting(NAVIDROME_URL_KEY, "http://nas:4533")
        .await
        .unwrap();

    forget_provider_sign_in(keyring, &db, &dir.0, "navidrome")
        .await
        .unwrap_err();
    let url = db.get_app_setting(NAVIDROME_URL_KEY).await.unwrap();
    assert_eq!(url.as_deref(), Some("http://nas:4533"));
    let password = load(keyring, &db, &dir.0, NAVIDROME_PASS_KEY).await;
    assert_eq!(password.as_deref(), Some("new"));

    keyring.lock(false);
    forget_provider_sign_in(keyring, &db, &dir.0, "navidrome")
        .await
        .unwrap();
    let url = db.get_app_setting(NAVIDROME_URL_KEY).await.unwrap();
    assert_eq!(url.as_deref(), Some(""));
    assert_eq!(load(keyring, &db, &dir.0, NAVIDROME_PASS_KEY).await, None);
}

#[tokio::test]
async fn signing_out_works_without_any_keyring() {
    let dir = DataDir::new();
    let db = Database::new_in_memory().await.unwrap();
    store_provider_secret_with_store(&NoopSecretStore, &dir.0, YOUTUBE_COOKIE_KEY, COOKIE).unwrap();
    let cookies = sign_in(&dir.0);
    assert!(cookies.exists());

    forget_provider_sign_in(&NoopSecretStore, &db, &dir.0, "youtube")
        .await
        .unwrap();

    assert!(!private_secrets_file(&dir.0).exists());
    assert!(!cookies.exists());
}

#[tokio::test]
async fn a_secret_saved_while_the_keyring_was_locked_wins_and_moves_there() {
    let dir = DataDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let keyring = FakeKeyring::leaked();
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "old").unwrap();
    keyring.lock(true);
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "new").unwrap();
    keyring.lock(false);
    // The keyring is tried again once it has accepted another sign-in.
    store_provider_secret_with_store(keyring, &dir.0, JELLYFIN_TOKEN_KEY, "token").unwrap();

    let password = load(keyring, &db, &dir.0, NAVIDROME_PASS_KEY).await;

    assert_eq!(password.as_deref(), Some("new"));
    assert_eq!(keyring.get(NAVIDROME_PASS_KEY).as_deref(), Some("new"));
    assert!(!private_secrets_file(&dir.0).exists());
}

#[tokio::test]
async fn a_keyring_that_refuses_a_secret_is_asked_once_and_loses_nothing() {
    let dir = DataDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let keyring = FakeKeyring::leaked();
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "old").unwrap();
    keyring.lock(true);
    // Left in the private file by an earlier run of the app.
    let left = serde_json::json!({ NAVIDROME_PASS_KEY: "new" }).to_string();
    std::fs::create_dir_all(private_secrets_file(&dir.0).parent().unwrap()).unwrap();
    std::fs::write(private_secrets_file(&dir.0), left).unwrap();
    let writes_before = keyring.writes.load(Ordering::Relaxed);

    for _ in 0..3 {
        let password = load(keyring, &db, &dir.0, NAVIDROME_PASS_KEY).await;
        assert_eq!(password.as_deref(), Some("new"));
    }
    assert_eq!(keyring.writes.load(Ordering::Relaxed), writes_before + 1);
}

#[tokio::test]
async fn a_sign_in_the_keyring_refused_is_not_offered_again_by_the_reload_after_it() {
    let dir = DataDir::new();
    let db = Database::new_in_memory().await.unwrap();
    let keyring = FakeKeyring::leaked();
    keyring.lock(true);
    store_provider_secret_with_store(keyring, &dir.0, NAVIDROME_PASS_KEY, "new").unwrap();
    let writes_before = keyring.writes.load(Ordering::Relaxed);

    let password = load(keyring, &db, &dir.0, NAVIDROME_PASS_KEY).await;

    assert_eq!(password.as_deref(), Some("new"));
    assert_eq!(keyring.writes.load(Ordering::Relaxed), writes_before);
}

#[test]
fn a_leftover_cookie_file_goes_when_nobody_is_signed_in() {
    let dir = DataDir::new();
    let cookies = youtube_cookies_file(&dir.0);
    std::fs::create_dir_all(cookies.parent().unwrap()).unwrap();
    std::fs::write(&cookies, "SAPISID=left").unwrap();

    // Signed in, but the keyring did not answer.
    let unread = HashMap::from([(YOUTUBE_ACCOUNT_LABEL_KEY.to_string(), "Ada".to_string())]);
    build_provider_registry(&unread, &dir.0, None, PlayingUri::default());
    assert!(cookies.exists());

    build_provider_registry(&HashMap::new(), &dir.0, None, PlayingUri::default());
    assert!(!cookies.exists());
}

#[tokio::test]
async fn a_run_gets_a_private_copy_that_does_not_outlive_it() {
    let dir = DataDir::new();
    let cookies = sign_in(&dir.0);

    let copy = CookieCopy::of(&cookies).await.unwrap();
    assert_ne!(copy.path(), cookies);
    assert_eq!(
        std::fs::read(copy.path()).unwrap(),
        std::fs::read(&cookies).unwrap()
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(copy.path()).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    drop(copy);
    assert_eq!(copies_left(&cookies), 0);

    std::mem::forget(CookieCopy::of(&cookies).await.unwrap());
    assert_eq!(copies_left(&cookies), 1);
    remove_leftover_copies(&cookies);
    assert_eq!(copies_left(&cookies), 0);
}

#[tokio::test]
async fn nobody_signed_in_means_no_copy_even_with_a_file() {
    let dir = DataDir::new();
    let cookies = youtube_cookies_file(&dir.0);
    std::fs::create_dir_all(cookies.parent().unwrap()).unwrap();
    std::fs::write(&cookies, "SAPISID=left").unwrap();

    assert!(CookieCopy::of(&cookies).await.is_none());
}

#[tokio::test]
async fn refreshed_cookies_are_kept_only_for_the_sign_in_they_came_from() {
    const REFRESHED: &str =
        "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t2147483647\tSAPISID\tsecond\n";
    let dir = DataDir::new();
    let cookies = sign_in(&dir.0);
    let read = || std::fs::read_to_string(&cookies).unwrap();
    let ended_run = async |after_start: &dyn Fn(), written: &str| {
        let copy = CookieCopy::of(&cookies).await.unwrap();
        after_start();
        std::fs::write(copy.path(), written).unwrap();
        copy.keep_refreshed().await;
    };

    // yt-dlp emptied the jar: that would sign the listener out.
    let before = read();
    ended_run(&|| {}, "# Netscape HTTP Cookie File\n").await;
    assert_eq!(read(), before);

    ended_run(&|| {}, REFRESHED).await;
    assert_eq!(read(), REFRESHED);

    let other_account = || youtube_cookies::store(&cookies, "SAPISID=other").unwrap();
    ended_run(&other_account, &REFRESHED.replace("second", "third")).await;
    assert!(read().contains("other"));

    ended_run(&|| youtube_cookies::deactivate(&cookies, false), REFRESHED).await;
    assert!(!cookies.exists());
    assert_eq!(copies_left(&cookies), 0);
}

#[cfg(unix)]
#[tokio::test]
async fn playback_hands_yt_dlp_a_copy_and_keeps_what_it_refreshed() {
    use providers::youtube::{StreamQuality, YtDlpRequest};
    use std::os::unix::fs::PermissionsExt;

    let dir = DataDir::new();
    let cookies = sign_in(&dir.0);
    let cache = dir.0.join("streams");
    let script = dir.0.join("fake-yt-dlp.sh");
    std::fs::write(
        &script,
        format!(
            "#!/bin/sh\n\
             while [ $# -gt 0 ]; do [ \"$1\" = --cookies ] && jar=\"$2\"; shift; done\n\
             echo \"$jar\" > '{root}/jar.txt'\n\
             printf '.youtube.com\\tTRUE\\t/\\tTRUE\\t2147483647\\tSAPISID\\tsecond\\n' > \"$jar\"\n\
             head -c 8192 /dev/zero > '{cache}/vid1.m4a'\n\
             echo '{cache}/vid1.m4a'\n",
            root = dir.0.display(),
            cache = cache.display(),
        ),
    )
    .unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();

    let request = YtDlpRequest {
        video_id: "vid1",
        watch_url: "https://www.youtube.com/watch?v=vid1",
        cache_dir: &cache,
        cookies_path: Some(&cookies),
        use_fallback_client: false,
        quality: StreamQuality::Best,
    };
    youtube_cookies::run_with_cookie_copy(tokio::process::Command::new(&script), &request)
        .await
        .unwrap();

    let jar = std::fs::read_to_string(dir.0.join("jar.txt")).unwrap();
    assert!(!jar.trim().is_empty());
    assert_ne!(Path::new(jar.trim()), cookies);
    assert!(
        std::fs::read_to_string(&cookies)
            .unwrap()
            .contains("second")
    );
    assert_eq!(copies_left(&cookies), 0);
}

/// A Jellyfin server that answers every sign-in with `status` and records the device ids.
async fn jellyfin_server(status: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let ids = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&ids);
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let mut request = String::new();
            let mut buf = [0u8; 4096];
            while !request.contains("\"Pw\"") {
                let read = socket.read(&mut buf).await.unwrap();
                assert!(read > 0, "the request ended early");
                request.push_str(&String::from_utf8_lossy(&buf[..read]));
            }
            let (_, rest) = request.split_once("DeviceId=\"").unwrap();
            let id = rest.split('"').next().unwrap().to_string();
            seen.lock().unwrap().push(id);
            let body = r#"{"AccessToken":"token","User":{"Id":"user"}}"#;
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = socket.write_all(reply.as_bytes()).await;
        }
    });
    (url, ids)
}

#[tokio::test]
async fn each_installation_signs_in_to_jellyfin_with_its_own_lasting_id() {
    let (url, ids) = jellyfin_server("200 OK").await;
    let desktop = Database::new_in_memory().await.unwrap();
    let laptop = Database::new_in_memory().await.unwrap();
    for db in [&desktop, &laptop, &desktop] {
        authenticate_jellyfin(db, &url, "alice", "secret")
            .await
            .unwrap();
    }

    let ids = ids.lock().unwrap().clone();
    assert_ne!(ids[0], ids[1]);
    assert_eq!(ids[0], ids[2]);
}

#[tokio::test]
async fn a_failed_jellyfin_sign_in_leaves_the_id_of_the_saved_token_alone() {
    let (url, _) = jellyfin_server("401 Unauthorized").await;
    let db = Database::new_in_memory().await.unwrap();
    authenticate_jellyfin(&db, &url, "alice", "wrong")
        .await
        .unwrap_err();
    assert_eq!(
        db.get_app_setting(JELLYFIN_DEVICE_ID_KEY).await.unwrap(),
        None
    );
}
