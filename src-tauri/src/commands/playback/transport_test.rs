//! Which of several files opened at almost the same time is loaded and announced.

use super::*;
use tokio::sync::oneshot;

type Outcome = Result<bool, CommandError>;

/// Stands in for the engine and for what the listener sees.
#[derive(Clone)]
struct Player {
    order: &'static LoadOrder,
    loaded: Arc<Mutex<Vec<&'static str>>>,
    announced: Arc<Mutex<Vec<&'static str>>>,
}

impl Player {
    fn new() -> Self {
        Self {
            order: Box::leak(Box::default()),
            loaded: Arc::default(),
            announced: Arc::default(),
        }
    }

    /// Opens `name`. The steps run before the file counts as checked, loaded or announced.
    async fn open_with(
        &self,
        name: &'static str,
        check: impl Future<Output = Result<(), CommandError>>,
        load: impl FnOnce() -> Result<(), CommandError> + Send + 'static,
        describe: impl Future<Output = ()>,
        announce: impl FnOnce() + Send + 'static,
    ) -> Outcome {
        let (loaded, announced) = (self.loaded.clone(), self.announced.clone());
        let load = move |(), still_latest: Box<dyn Fn() -> bool + Send + Sync>| {
            load()?;
            if !still_latest() {
                return Ok(false);
            }
            loaded.lock_safe().push(name);
            Ok(true)
        };
        let announce = move |()| {
            announce();
            announced.lock_safe().push(name);
        };
        self.order.run(check, load, describe, announce).await
    }

    async fn open(&self, name: &'static str) -> Outcome {
        self.open_with(name, async { Ok(()) }, || Ok(()), async {}, || {})
            .await
    }

    /// Opens a file that fails its check.
    async fn open_missing(&self) -> Outcome {
        self.open_with("missing", async { Err(gone()) }, || Ok(()), async {}, || {})
            .await
    }

    fn loaded(&self) -> Vec<&'static str> {
        self.loaded.lock_safe().clone()
    }

    fn announced(&self) -> Vec<&'static str> {
        self.announced.lock_safe().clone()
    }
}

fn gone() -> CommandError {
    CommandError::not_found("gone")
}

#[tokio::test]
async fn files_opened_one_after_another_are_all_loaded() {
    let player = Player::new();
    assert_eq!(player.open_missing().await, Err(gone()));
    for name in ["first", "second"] {
        assert_eq!(player.open(name).await, Ok(true));
    }
    assert_eq!(player.loaded(), ["first", "second"]);
    assert_eq!(player.announced(), ["first", "second"]);
}

#[tokio::test]
async fn a_load_error_of_the_newest_file_is_reported() {
    let player = Player::new();
    let opened = player
        .open_with("first", async { Ok(()) }, || Err(gone()), async {}, || {})
        .await;
    assert_eq!(opened, Err(gone()));
    assert_eq!(player.announced(), [""; 0]);
}

#[tokio::test]
async fn a_file_overtaken_while_it_is_checked_is_not_loaded() {
    for answer in [Ok(()), Err(gone())] {
        let player = Player::new();
        let check = async {
            assert_eq!(player.open("second").await, Ok(true));
            answer
        };
        let first = player
            .open_with("first", check, || Ok(()), async {}, || {})
            .await;

        assert_eq!(first, Ok(false));
        assert_eq!(player.loaded(), ["second"]);
        assert_eq!(player.announced(), ["second"]);
    }
}

/// A provider track takes seconds to load.
#[tokio::test]
async fn a_file_overtaken_while_it_loads_is_not_announced() {
    for answer in [Ok(()), Err(gone())] {
        let player = Player::new();
        let (later, runtime) = (player.clone(), tokio::runtime::Handle::current());
        let load = move || {
            assert_eq!(runtime.block_on(later.open("second")), Ok(true));
            answer
        };
        let first = player
            .open_with("first", async { Ok(()) }, load, async {}, || {})
            .await;

        assert_eq!(first, Ok(false));
        assert_eq!(player.announced(), ["second"]);
    }
}

#[tokio::test]
async fn a_file_overtaken_before_it_is_announced_stays_silent() {
    let player = Player::new();
    let describe = async { assert_eq!(player.open("second").await, Ok(true)) };
    let first = player
        .open_with("first", async { Ok(()) }, || Ok(()), describe, || {})
        .await;

    assert_eq!(first, Ok(false));
    assert_eq!(player.announced(), ["second"]);
}

/// Only the error of the later file is shown, and the older one is not started after all.
#[tokio::test]
async fn a_file_overtaken_by_one_that_fails_is_not_loaded() {
    let player = Player::new();
    let check = async {
        assert_eq!(player.open_missing().await, Err(gone()));
        Ok(())
    };
    let first = player
        .open_with("first", check, || Ok(()), async {}, || {})
        .await;

    assert_eq!(first, Ok(false));
    assert_eq!(player.loaded(), [""; 0]);
    assert_eq!(player.announced(), [""; 0]);
}

/// All threads for blocking work are busy, so the load of the first file has to wait for one.
#[test]
fn a_file_overtaken_while_its_load_waits_for_a_thread_is_not_loaded() {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .max_blocking_threads(1)
        .build()
        .unwrap();
    runtime.block_on(async {
        let player = Player::new();
        let (release, released) = oneshot::channel::<()>();
        let busy = tokio::task::spawn_blocking(|| released.blocking_recv().unwrap());

        let (first, second, ()) =
            tokio::join!(player.open("first"), player.open("second"), async {
                release.send(()).unwrap();
                busy.await.unwrap();
            });

        assert_eq!((first, second), (Ok(false), Ok(true)));
        assert_eq!(player.loaded(), ["second"]);
    });
}

/// The second file is ready to be announced, but has to wait for the first. The third is opened
/// in the meantime.
#[tokio::test]
async fn a_file_overtaken_while_it_waits_for_its_announcement_stays_silent() {
    let player = Player::new();
    let (started, first_announcing) = oneshot::channel();
    let (finish, finished) = oneshot::channel::<()>();
    let announce = move || {
        started.send(()).unwrap();
        finished.blocking_recv().unwrap();
    };
    let (described, second_ready) = oneshot::channel();

    let (first, second, third) = tokio::join!(
        player.open_with("first", async { Ok(()) }, || Ok(()), async {}, announce),
        async {
            first_announcing.await.unwrap();
            let describe = async { described.send(()).unwrap() };
            player
                .open_with("second", async { Ok(()) }, || Ok(()), describe, || {})
                .await
        },
        async {
            second_ready.await.unwrap();
            // Gives the second one time to get in line behind the first.
            tokio::time::sleep(Duration::from_millis(50)).await;
            let check = async {
                finish.send(()).unwrap();
                Ok(())
            };
            player
                .open_with("third", check, || Ok(()), async {}, || {})
                .await
        }
    );

    assert_eq!((first, second, third), (Ok(true), Ok(false), Ok(true)));
    assert_eq!(player.announced(), ["first", "third"]);
}

#[test]
fn radio_stream_url_rejects_local_files_and_non_http_schemes() {
    use super::super::radio::validate_radio_stream_url;

    assert!(validate_radio_stream_url("https://stream.example.com/live").is_ok());
    assert!(validate_radio_stream_url("  http://radio.example.com:8000/stream  ").is_ok());
    assert!(validate_radio_stream_url("file:///etc/passwd").is_err());
    assert!(validate_radio_stream_url("/etc/passwd").is_err());
    assert!(validate_radio_stream_url("ftp://example.com/stream").is_err());
    assert!(validate_radio_stream_url("").is_err());
}
