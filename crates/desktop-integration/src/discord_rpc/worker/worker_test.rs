use super::*;
use crate::discord_rpc::transport::read_ipc_frame;
use tokio::task::JoinHandle;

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

/// A worker wired to an in-memory pipe, and the Discord end of that pipe.
fn running_worker() -> (
    UnboundedSender<DiscordRpcCommand>,
    tokio::io::DuplexStream,
    JoinHandle<()>,
) {
    let (commands, discord, running, _) = running_worker_with_status();
    (commands, discord, running)
}

fn running_worker_with_status() -> (
    UnboundedSender<DiscordRpcCommand>,
    tokio::io::DuplexStream,
    JoinHandle<()>,
    Arc<RwLock<DiscordRpcStatus>>,
) {
    let status = Arc::new(RwLock::new(DiscordRpcStatus {
        enabled: true,
        connected: false,
        client_id: "1".to_string(),
        current_activity: None,
    }));
    let mut worker = DiscordRpcWorker::new(true, "1".to_string(), status.clone());
    let (ours, discord) = tokio::io::duplex(16 * 1024);
    let (read_half, write_half) = tokio::io::split(ours);
    worker.attach(Box::new(read_half), Box::new(write_half));
    let (commands, rx) = unbounded_channel();
    let running = tokio::spawn(async move { worker.run(rx).await });
    (commands, discord, running, status)
}

#[tokio::test]
async fn shows_disconnected_as_soon_as_discord_closes_the_pipe() {
    let (_commands, discord, running, status) = running_worker_with_status();
    assert!(status.read().unwrap().connected);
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

fn track(title: &str) -> DiscordTrackInfo {
    DiscordTrackInfo {
        title: title.to_string(),
        artist: "amazarashi".to_string(),
        album: "Single".to_string(),
        duration_ms: 300_000,
        art_url: None,
    }
}

fn awaiting(title: &str) -> DiscordRpcCommand {
    DiscordRpcCommand::UpdateTrack {
        track: track(title),
        awaiting_cover: true,
    }
}

fn resolved(title: &str, art_url: &str) -> DiscordRpcCommand {
    DiscordRpcCommand::ResolveCover {
        track: track(title),
        art_url: Some(art_url.to_string()),
    }
}

/// The next activity sent to Discord within `wait`, if any.
async fn next_activity(
    discord: &mut tokio::io::DuplexStream,
    wait: Duration,
) -> Option<serde_json::Value> {
    let (_, payload) = tokio::time::timeout(wait, read_ipc_frame(discord))
        .await
        .ok()?
        .ok()?;
    let frame: serde_json::Value = serde_json::from_str(&payload).ok()?;
    Some(frame["args"]["activity"].clone())
}

const COVER: &str = "https://example.com/cover.jpg";

#[tokio::test(start_paused = true)]
async fn sends_a_new_track_once_with_its_cover() {
    let (commands, mut discord, running) = running_worker();
    assert!(commands.send(awaiting("First")).is_ok());
    assert!(
        next_activity(&mut discord, Duration::from_secs(1))
            .await
            .is_none()
    );

    assert!(commands.send(resolved("First", COVER)).is_ok());
    let activity = next_activity(&mut discord, Duration::from_secs(1))
        .await
        .expect("sent as soon as the cover is known");
    assert_eq!(activity["assets"]["large_image"], COVER);
    assert!(
        next_activity(&mut discord, Duration::from_secs(10))
            .await
            .is_none()
    );
    running.abort();
}

#[tokio::test(start_paused = true)]
async fn stops_waiting_for_a_slow_cover_and_adds_it_later() {
    let (commands, mut discord, running) = running_worker();
    assert!(commands.send(awaiting("First")).is_ok());

    let activity = next_activity(&mut discord, COVER_WAIT + Duration::from_secs(1))
        .await
        .expect("sent once the wait is over");
    assert_eq!(activity["details"], "First");
    assert_ne!(activity["assets"]["large_image"], COVER);

    assert!(commands.send(resolved("First", COVER)).is_ok());
    let activity = next_activity(&mut discord, Duration::from_secs(2))
        .await
        .expect("the late cover is still shown");
    assert_eq!(activity["assets"]["large_image"], COVER);
    running.abort();
}

#[tokio::test(start_paused = true)]
async fn ignores_the_cover_of_a_track_that_is_no_longer_playing() {
    let (commands, mut discord, running) = running_worker();
    assert!(commands.send(awaiting("First")).is_ok());
    assert!(commands.send(awaiting("Second")).is_ok());
    assert!(commands.send(resolved("First", COVER)).is_ok());

    let activity = next_activity(&mut discord, COVER_WAIT + Duration::from_secs(1))
        .await
        .expect("the current track is sent");
    assert_eq!(activity["details"], "Second");
    assert_ne!(activity["assets"]["large_image"], COVER);
    running.abort();
}

#[tokio::test(start_paused = true)]
async fn an_update_that_brings_the_cover_ends_the_wait() {
    let (commands, mut discord, running) = running_worker();
    assert!(commands.send(awaiting("First")).is_ok());
    let with_art = DiscordTrackInfo {
        art_url: Some(COVER.to_string()),
        ..track("First")
    };
    assert!(
        commands
            .send(DiscordRpcCommand::UpdateTrack {
                track: with_art,
                awaiting_cover: false,
            })
            .is_ok()
    );

    let activity = next_activity(&mut discord, Duration::from_secs(1))
        .await
        .expect("sent without waiting");
    assert_eq!(activity["assets"]["large_image"], COVER);
    running.abort();
}

#[tokio::test(start_paused = true)]
async fn keeps_the_progress_bar_running_while_waiting() {
    let (commands, mut discord, running) = running_worker();
    assert!(commands.send(awaiting("First")).is_ok());
    assert!(
        commands
            .send(DiscordRpcCommand::UpdatePlayback {
                state: PlaybackState::Playing,
                position_ms: 10_000,
                duration_ms: 300_000,
            })
            .is_ok()
    );
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert!(commands.send(resolved("First", COVER)).is_ok());

    let activity = next_activity(&mut discord, Duration::from_secs(1))
        .await
        .expect("sent with the cover");
    let start = activity["timestamps"]["start"]
        .as_u64()
        .expect("a playing track has a start time");
    let played = unix_now().saturating_sub(start);
    assert!((12..=14).contains(&played), "played {played} s");
    running.abort();
}

/// Runs on the real clock, which Discord's times are taken from.
#[tokio::test]
async fn a_held_track_does_not_take_over_the_previous_ones_start_time() {
    let (commands, mut discord, running) = running_worker();
    let playing = |position_ms, duration_ms| DiscordRpcCommand::UpdatePlayback {
        state: PlaybackState::Playing,
        position_ms,
        duration_ms,
    };
    let first = DiscordRpcCommand::UpdateTrack {
        track: track("First"),
        awaiting_cover: false,
    };
    assert!(commands.send(first).is_ok());
    assert!(commands.send(playing(101_000, 300_000)).is_ok());
    next_activity(&mut discord, Duration::from_secs(2))
        .await
        .expect("the first track is sent");

    // The next track is 101 s long, so counted from the first one's start it "ends" 2 s in.
    let next = DiscordTrackInfo {
        duration_ms: 101_000,
        ..track("Second")
    };
    let switched = unix_now();
    let held = DiscordRpcCommand::UpdateTrack {
        track: next.clone(),
        awaiting_cover: true,
    };
    assert!(commands.send(held).is_ok());
    assert!(commands.send(playing(0, 101_000)).is_ok());
    tokio::time::sleep(Duration::from_millis(2600)).await;
    let cover = DiscordRpcCommand::ResolveCover {
        track: next,
        art_url: Some(COVER.to_string()),
    };
    assert!(commands.send(cover).is_ok());

    let activity = next_activity(&mut discord, Duration::from_secs(2))
        .await
        .expect("the next track is sent");
    let start = activity["timestamps"]["start"]
        .as_u64()
        .expect("a playing track has a start time");
    assert!(
        start <= switched + 1,
        "started {} s after the switch",
        start - switched
    );
    running.abort();
}

#[tokio::test(start_paused = true)]
async fn a_station_does_not_keep_the_length_of_the_song_before() {
    let (commands, mut discord, running) = running_worker();
    let update = |track| DiscordRpcCommand::UpdateTrack {
        track,
        awaiting_cover: false,
    };
    assert!(commands.send(update(track("Song"))).is_ok());
    let song = next_activity(&mut discord, Duration::from_secs(5))
        .await
        .expect("the song");
    assert!(song["timestamps"]["end"].is_number());

    let station = DiscordTrackInfo {
        duration_ms: 0,
        ..track("Station")
    };
    assert!(commands.send(update(station)).is_ok());
    let station = next_activity(&mut discord, Duration::from_secs(5))
        .await
        .expect("the station");
    assert!(station["timestamps"]["start"].is_number());
    assert!(station["timestamps"]["end"].is_null());
    running.abort();
}

/// A song paused at 2 s, as Discord shows it. Runs on the real clock, like the test above.
async fn paused_at_two_seconds(
    duration_ms: u64,
) -> (
    UnboundedSender<DiscordRpcCommand>,
    tokio::io::DuplexStream,
    JoinHandle<()>,
) {
    let (commands, mut discord, running) = running_worker();
    let song = DiscordRpcCommand::UpdateTrack {
        track: DiscordTrackInfo {
            duration_ms,
            ..track("Song")
        },
        awaiting_cover: false,
    };
    assert!(commands.send(song).is_ok());
    assert!(commands.send(at_two_seconds(PlaybackState::Paused)).is_ok());
    let paused = next_activity(&mut discord, Duration::from_secs(2))
        .await
        .expect("the paused song is sent");
    assert!(paused.get("timestamps").is_none());
    (commands, discord, running)
}

fn at_two_seconds(state: PlaybackState) -> DiscordRpcCommand {
    DiscordRpcCommand::UpdatePlayback {
        state,
        position_ms: 2_000,
        duration_ms: 0,
    }
}

#[tokio::test]
async fn a_paused_song_is_not_sent_again_because_time_passes() {
    let (commands, mut discord, running) = paused_at_two_seconds(300_000).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    assert!(commands.send(at_two_seconds(PlaybackState::Paused)).is_ok());

    let again = next_activity(&mut discord, Duration::from_millis(1500)).await;
    assert!(
        again.is_none(),
        "nothing has changed, but Discord got {again:?}"
    );
    running.abort();
}

#[tokio::test]
async fn a_song_resumed_after_a_long_pause_keeps_its_position() {
    // Had it gone on playing, it would have ended during the pause.
    let (commands, mut discord, running) = paused_at_two_seconds(3_000).await;
    tokio::time::sleep(Duration::from_secs(4)).await;
    let resumed = unix_now();
    assert!(
        commands
            .send(at_two_seconds(PlaybackState::Playing))
            .is_ok()
    );

    let activity = next_activity(&mut discord, Duration::from_secs(2))
        .await
        .expect("the resumed song is sent");
    let start = activity["timestamps"]["start"]
        .as_u64()
        .expect("a playing track has a start time");
    assert!(start < resumed, "the bar starts again from 0");
    running.abort();
}
