use super::*;

#[test]
fn waits_until_the_bar_has_passed_the_end_of_the_track() {
    let wait = |now| time_until_overrun(1_000, 180_500, now);
    assert_eq!(wait(1_000), Some(Duration::from_secs(182)));
    assert_eq!(wait(1_181), Some(Duration::from_secs(1)));
    assert_eq!(wait(5_000), Some(Duration::ZERO));
}

#[test]
fn never_wakes_for_a_track_without_a_length() {
    assert_eq!(time_until_overrun(1_000, 0, 5_000), None);
    assert_eq!(time_until_overrun(1_000, 900, 5_000), None);
}

#[tokio::test]
async fn shows_disconnected_as_soon_as_discord_closes_the_pipe() {
    let status = Arc::new(RwLock::new(DiscordRpcStatus {
        enabled: true,
        connected: false,
        client_id: "1".to_string(),
        current_activity: None,
    }));
    let mut worker = DiscordRpcWorker::new(true, "1".to_string(), status.clone());
    let (ours, discord) = tokio::io::duplex(1024);
    let (read_half, write_half) = tokio::io::split(ours);
    worker.attach(Box::new(read_half), Box::new(write_half));
    assert!(status.read().unwrap().connected);

    let (_commands, rx) = unbounded_channel();
    let running = tokio::spawn(async move { worker.run(rx).await });
    drop(discord);

    let cleared = tokio::time::timeout(Duration::from_secs(5), async {
        while status.read().unwrap().connected {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await;
    running.abort();
    assert!(cleared.is_ok(), "the closed connection was not noticed");
}
