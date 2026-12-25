//! Which of several files opened at almost the same time is loaded.

use super::*;
use tokio::sync::oneshot;
use tokio::task::yield_now;

type Outcome = Result<bool, &'static str>;

/// Stands in for the engine and for what the listener sees.
#[derive(Default)]
struct Player {
    /// Counts the loads. Like the engine, it drops one that another one overtook on the way.
    generation: Mutex<u32>,
    loaded: Mutex<Vec<&'static str>>,
    announced: Mutex<Vec<&'static str>>,
}

impl Player {
    /// Opens `name`. The check ends when `checked` gets an answer, the load when `loaded` does.
    /// A second load of the same file succeeds at once.
    async fn open(
        &self,
        order: &LoadOrder,
        name: &'static str,
        checked: oneshot::Receiver<Result<(), &'static str>>,
        loaded: oneshot::Receiver<Result<(), &'static str>>,
    ) -> Outcome {
        self.open_and_announce(order, name, checked, loaded, ready(Ok(())))
            .await
    }

    /// The announcement ends when `announced` gets an answer.
    async fn open_and_announce(
        &self,
        order: &LoadOrder,
        name: &'static str,
        checked: oneshot::Receiver<Result<(), &'static str>>,
        loaded: oneshot::Receiver<Result<(), &'static str>>,
        announced: oneshot::Receiver<Result<(), &'static str>>,
    ) -> Outcome {
        let loaded = Mutex::new(Some(loaded));
        order
            .run(
                async { checked.await.unwrap().map(|()| name) },
                |name| {
                    let answer = loaded.lock_safe().take();
                    async move {
                        let generation = self.next_generation();
                        if let Some(answer) = answer {
                            answer.await.unwrap()?;
                        }
                        if *self.generation.lock_safe() == generation {
                            self.loaded.lock_safe().push(name);
                        }
                        Ok(())
                    }
                },
                |name| async move {
                    announced.await.unwrap()?;
                    self.announced.lock_safe().push(name);
                    Ok(())
                },
            )
            .await
    }

    fn next_generation(&self) -> u32 {
        let mut generation = self.generation.lock_safe();
        *generation += 1;
        *generation
    }

    fn loaded(&self) -> Vec<&'static str> {
        self.loaded.lock_safe().clone()
    }

    fn announced(&self) -> Vec<&'static str> {
        self.announced.lock_safe().clone()
    }
}

async fn let_the_others_run() {
    for _ in 0..5 {
        yield_now().await;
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
            let_the_others_run().await;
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

/// The engine drops the first one without an error, although the second is not loaded yet.
#[tokio::test]
async fn a_track_overtaken_by_one_that_still_loads_waits_for_it() {
    for (answer, winner) in [(Ok(()), "second"), (Err("offline"), "first")] {
        let (order, player) = (LoadOrder::new(), Player::default());
        let (first_resolved, first_loaded) = oneshot::channel();
        let (second_resolved, second_loaded) = oneshot::channel();

        let (first, second, ()) = tokio::join!(
            player.open(&order, "first", ready(Ok(())), first_loaded),
            player.open(&order, "second", ready(Ok(())), second_loaded),
            async {
                first_resolved.send(Ok(())).unwrap();
                let_the_others_run().await;
                assert_eq!(player.announced(), [""; 0]);
                second_resolved.send(answer).unwrap();
            }
        );

        assert_eq!(first, Ok(winner == "first"));
        assert_eq!(second, answer.map(|()| true));
        assert_eq!(player.loaded(), [winner]);
        assert_eq!(player.announced(), [winner]);
    }
}

/// Otherwise the title of an earlier song would stay over the one that plays.
#[tokio::test]
async fn the_file_loaded_last_is_announced_last() {
    let (order, player) = (LoadOrder::new(), Player::default());
    let (finish, first_announced) = oneshot::channel();

    let (first, second, third, ()) = tokio::join!(
        player.open_and_announce(
            &order,
            "first",
            ready(Ok(())),
            ready(Ok(())),
            first_announced
        ),
        player.open(&order, "second", ready(Ok(())), ready(Ok(()))),
        player.open(&order, "third", ready(Ok(())), ready(Ok(()))),
        async {
            let_the_others_run().await;
            finish.send(Ok(())).unwrap();
        }
    );

    assert_eq!(player.loaded(), ["first", "second", "third"]);
    assert_eq!((first, second, third), (Ok(true), Ok(false), Ok(true)));
    assert_eq!(player.announced(), ["first", "third"]);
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
