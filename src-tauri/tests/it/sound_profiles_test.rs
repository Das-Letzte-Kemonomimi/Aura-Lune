//! Per-device sound profiles: which sound is loaded and saved as the output moves around.
//! Nothing is played; device names are made up.

use audio_engine::AudioEngine;
use auralune_desktop::setup::sound_profiles::SoundProfiles;
use domain::CrossfeedConfig;
use std::sync::Arc;
use storage::Database;

const HEADPHONES: &str = "alsa_output.test-headphones";
const SPEAKERS: &str = "alsa_output.test-speakers";

struct Rig {
    engine: Arc<AudioEngine>,
    db: Arc<Database>,
    profiles: SoundProfiles,
}

/// One run of the app on a given database.
fn start_app(db: Arc<Database>) -> Rig {
    let engine = Arc::new(AudioEngine::new().expect("engine"));
    let profiles = SoundProfiles::new(engine.clone(), db.clone());
    profiles.enable();
    Rig {
        engine,
        db,
        profiles,
    }
}

async fn fresh_app() -> Rig {
    start_app(Arc::new(Database::new_in_memory().await.expect("db")))
}

impl Rig {
    fn set_crossfeed(&self, enabled: bool) {
        self.engine
            .set_crossfeed(CrossfeedConfig {
                enabled,
                ..CrossfeedConfig::default()
            })
            .expect("crossfeed");
    }

    fn crossfeed(&self) -> bool {
        self.engine.crossfeed_config().enabled
    }
}

#[tokio::test]
async fn each_device_gets_its_sound_back() {
    let app = fresh_app().await;
    app.profiles.follow(SPEAKERS).await.unwrap();

    // The user plugs in headphones, opts them in and switches crossfeed on.
    app.profiles.follow(HEADPHONES).await.unwrap();
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.set_crossfeed(true);

    let back = app.profiles.follow(SPEAKERS).await.unwrap().expect("loads");
    assert_eq!(back.device_label, None, "speakers use the shared sound");
    assert!(!app.crossfeed(), "crossfeed must not follow to speakers");

    let again = app
        .profiles
        .follow(HEADPHONES)
        .await
        .unwrap()
        .expect("loads");
    assert_eq!(again.device_label.as_deref(), Some("Headphones"));
    assert!(app.crossfeed());
}

#[tokio::test]
async fn changes_to_the_shared_sound_survive_a_visit_to_a_profiled_device() {
    let app = fresh_app().await;
    app.profiles.follow(HEADPHONES).await.unwrap();
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.profiles.follow(SPEAKERS).await.unwrap();

    app.set_crossfeed(true);
    app.profiles.follow(HEADPHONES).await.unwrap();
    assert!(!app.crossfeed());
    app.profiles.follow(SPEAKERS).await.unwrap();
    assert!(app.crossfeed());
}

#[tokio::test]
async fn starting_the_app_loads_the_profile_instead_of_overwriting_it() {
    let first_run = fresh_app().await;
    first_run
        .profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    let bands = [5.0, 4.0, 3.0, 2.0, 1.0, 0.0, -1.0, -2.0, -3.0, -4.0];
    first_run
        .engine
        .apply_auto_eq_profile(&bands, -5.0)
        .unwrap();
    first_run.profiles.note_auto_eq("HD 600", bands);
    first_run.profiles.close().await.unwrap();

    // A new engine starts with a flat equalizer.
    let second_run = start_app(first_run.db.clone());
    let applied = second_run
        .profiles
        .follow(HEADPHONES)
        .await
        .unwrap()
        .expect("the profile is loaded at start-up");

    assert_eq!(applied.profile.auto_eq_name.as_deref(), Some("HD 600"));
    assert_eq!(second_run.engine.sound_profile().equalizer_bands, bands);
    let stored = second_run
        .db
        .get_device_sound_profile(HEADPHONES)
        .await
        .unwrap()
        .expect("still saved");
    assert_eq!(stored.profile.equalizer_bands, bands);
}

#[tokio::test]
async fn starting_on_another_device_restores_the_shared_sound() {
    let first_run = fresh_app().await;
    first_run
        .profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    first_run.set_crossfeed(true);
    first_run.profiles.close().await.unwrap();

    // The UI restores the last crossfeed setting (the headphones') before profiles start.
    let second_run = start_app(first_run.db.clone());
    second_run.set_crossfeed(true);
    second_run.profiles.follow(SPEAKERS).await.unwrap();

    assert!(!second_run.crossfeed());
}

#[tokio::test]
async fn forgetting_a_device_keeps_what_is_playing() {
    let app = fresh_app().await;
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.set_crossfeed(true);

    app.profiles.forget(HEADPHONES).await.unwrap();

    assert!(app.crossfeed());
    assert!(app.profiles.follow(SPEAKERS).await.unwrap().is_none());
    assert!(
        app.db
            .list_device_sound_profiles()
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn nothing_is_loaded_before_the_ui_has_restored_its_settings() {
    let db = Arc::new(Database::new_in_memory().await.expect("db"));
    start_app(db.clone())
        .profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    let engine = Arc::new(AudioEngine::new().expect("engine"));
    let waiting = SoundProfiles::new(engine, db);

    assert!(waiting.follow(HEADPHONES).await.unwrap().is_none());
}

/// Makes loading a sound fail at its last step, after the engine already has it.
async fn break_loading(db: &Database) {
    sqlx::query(
        "CREATE TRIGGER broken BEFORE INSERT ON app_settings \
         WHEN NEW.key = 'parametric_eq_state' BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
    )
    .execute(db.pool())
    .await
    .expect("trigger");
}

async fn repair_loading(db: &Database) {
    sqlx::query("DROP TRIGGER broken;")
        .execute(db.pool())
        .await
        .expect("drop trigger");
}

#[tokio::test]
async fn a_failed_load_does_not_save_one_devices_sound_into_another() {
    let app = fresh_app().await;
    app.set_crossfeed(true);
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.profiles.follow(SPEAKERS).await.unwrap();
    app.set_crossfeed(false);
    app.profiles.remember(SPEAKERS, "Speakers").await.unwrap();

    break_loading(&app.db).await;
    // The watcher keeps trying.
    assert!(app.profiles.follow(HEADPHONES).await.is_err());
    assert!(app.profiles.follow(HEADPHONES).await.is_err());

    let speakers = app
        .db
        .get_device_sound_profile(SPEAKERS)
        .await
        .unwrap()
        .expect("saved");
    assert!(!speakers.profile.crossfeed.enabled);

    repair_loading(&app.db).await;
    let applied = app
        .profiles
        .follow(HEADPHONES)
        .await
        .unwrap()
        .expect("loads once it can");
    assert_eq!(applied.device_label.as_deref(), Some("Headphones"));
    assert!(app.crossfeed());
}

#[tokio::test]
async fn a_failed_load_keeps_the_shared_sound() {
    let app = fresh_app().await;
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.set_crossfeed(true);
    app.profiles.follow(SPEAKERS).await.unwrap();
    assert!(!app.crossfeed());

    break_loading(&app.db).await;
    assert!(app.profiles.follow(HEADPHONES).await.is_err());
    assert!(app.profiles.follow(HEADPHONES).await.is_err());

    repair_loading(&app.db).await;
    app.profiles.follow(SPEAKERS).await.unwrap();
    assert!(
        !app.crossfeed(),
        "the speakers must not get the headphones' sound"
    );
}

#[tokio::test]
async fn a_change_after_a_look_that_found_nothing_is_still_saved() {
    let app = fresh_app().await;
    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    app.profiles.follow(HEADPHONES).await.unwrap();
    app.profiles.follow(HEADPHONES).await.unwrap();

    app.set_crossfeed(true);
    app.profiles.follow(HEADPHONES).await.unwrap();

    let stored = app.db.get_device_sound_profile(HEADPHONES).await.unwrap();
    assert!(stored.expect("saved").profile.crossfeed.enabled);
}

#[tokio::test]
async fn knows_whether_any_device_has_a_sound() {
    let app = fresh_app().await;
    assert!(!app.profiles.any_saved().await.unwrap());

    app.profiles
        .remember(HEADPHONES, "Headphones")
        .await
        .unwrap();
    assert!(app.profiles.any_saved().await.unwrap());

    app.profiles.forget(HEADPHONES).await.unwrap();
    assert!(!app.profiles.any_saved().await.unwrap());
}
