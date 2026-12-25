//! Which of several files opened at almost the same time is loaded.

use super::*;
use tokio::sync::oneshot;
use tokio::task::yield_now;

type Outcome = Result<bool, &'static str>;

/// What was loaded, in order.
#[derive(Default)]
struct Player(Mutex<Vec<&'static str>>);

impl Player {
    /// Opens `name`. The check ends when `checked` gets an answer, the load when `loaded` does.
    async fn open(
        &self,
        order: &LoadOrder,
        name: &'static str,
        checked: oneshot::Receiver<Result<(), &'static str>>,
        loaded: oneshot::Receiver<Result<(), &'static str>>,
    ) -> Outcome {
        order
            .run(
                async { checked.await.unwrap().map(|()| name) },
                |name| async move {
                    loaded.await.unwrap()?;
                    self.0.lock_safe().push(name);
                    Ok(())
                },
            )
            .await
    }

    fn loaded(&self) -> Vec<&'static str> {
        self.0.lock_safe().clone()
    }
}

fn ready(answer: Result<(), &'static str>) -> oneshot::Receiver<Result<(), &'static str>> {
    let (tx, rx) = oneshot::channel();
    tx.send(answer).unwrap();
    rx
}

#[tokio::test]
async fn a_file_opened_while_an_earlier_one_is_checked_wins() {
    let (order, player) = (LoadOrder::new(), Player::default());
    let (disk_awake, checked) = oneshot::channel();

    let (first, second) = tokio::join!(
        player.open(&order, "first", checked, ready(Ok(()))),
        async {
            let second = player
                .open(&order, "second", ready(Ok(())), ready(Ok(())))
                .await;
            disk_awake.send(Ok(())).unwrap();
            second
        }
    );

    assert_eq!((first, second), (Ok(false), Ok(true)));
    assert_eq!(player.loaded(), ["second"]);
}

/// Its caller plays next, which must not start the song from before.
#[tokio::test]
async fn an_overtaken_file_waits_until_the_later_one_is_loaded() {
    let (order, player) = (LoadOrder::new(), Player::default());
    let (disk_awake, checked) = oneshot::channel();
    let (finish, second_loaded) = oneshot::channel();

    let first = async {
        let outcome = player.open(&order, "first", checked, ready(Ok(()))).await;
        (outcome, player.loaded())
    };
    let (first, second, ()) = tokio::join!(
        first,
        player.open(&order, "second", ready(Ok(())), second_loaded),
        async {
            disk_awake.send(Ok(())).unwrap();
            for _ in 0..5 {
                yield_now().await;
            }
            assert_eq!(player.loaded(), [""; 0]);
            finish.send(Ok(())).unwrap();
        }
    );

    assert_eq!(first, (Ok(false), vec!["second"]));
    assert_eq!(second, Ok(true));
}

#[tokio::test]
async fn an_overtaken_file_that_cannot_be_opened_reports_nothing() {
    let (order, player) = (LoadOrder::new(), Player::default());
    let (disk_awake, checked) = oneshot::channel();

    let (first, _) = tokio::join!(
        player.open(&order, "first", checked, ready(Ok(()))),
        async {
            let second = player
                .open(&order, "second", ready(Ok(())), ready(Ok(())))
                .await;
            disk_awake.send(Err("gone")).unwrap();
            second
        }
    );

    assert_eq!(first, Ok(false));
}

/// A provider track takes seconds to load, and the engine drops it when another one was loaded
/// meanwhile. It must not be announced then, nor its error shown.
#[tokio::test]
async fn a_track_overtaken_while_it_loads_does_not_count_as_loaded() {
    for answer in [Ok(()), Err("offline")] {
        let (order, player) = (LoadOrder::new(), Player::default());
        let (resolved, first_loaded) = oneshot::channel();

        let (first, second) = tokio::join!(
            player.open(&order, "first", ready(Ok(())), first_loaded),
            async {
                let second = player
                    .open(&order, "second", ready(Ok(())), ready(Ok(())))
                    .await;
                resolved.send(answer).unwrap();
                second
            }
        );

        assert_eq!((first, second), (Ok(false), Ok(true)));
    }
}

#[tokio::test]
async fn a_file_is_loaded_when_the_later_one_cannot_be_opened() {
    for (check, load) in [(Err("gone"), Ok(())), (Ok(()), Err("damaged"))] {
        let (order, player) = (LoadOrder::new(), Player::default());
        let (disk_awake, checked) = oneshot::channel();

        let (first, second) = tokio::join!(
            player.open(&order, "first", checked, ready(Ok(()))),
            async {
                let second = player
                    .open(&order, "second", ready(check), ready(load))
                    .await;
                disk_awake.send(Ok(())).unwrap();
                second
            }
        );

        assert_eq!(first, Ok(true));
        assert!(second.is_err());
        assert_eq!(player.loaded(), ["first"]);
    }
}

#[tokio::test]
async fn files_opened_one_after_another_are_all_loaded() {
    let (order, player) = (LoadOrder::new(), Player::default());
    let missing = player
        .open(&order, "missing", ready(Err("gone")), ready(Ok(())))
        .await;
    assert_eq!(missing, Err("gone"));
    for name in ["first", "second"] {
        let opened = player
            .open(&order, name, ready(Ok(())), ready(Ok(())))
            .await;
        assert_eq!(opened, Ok(true));
    }
    assert_eq!(player.loaded(), ["first", "second"]);
}
