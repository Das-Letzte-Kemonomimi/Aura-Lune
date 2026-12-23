mod common;

use common::setup_test_db;
use domain::SoundProfile;
use storage::DeviceSoundProfile;

fn headphones(preamp_db: f64) -> DeviceSoundProfile {
    DeviceSoundProfile {
        device: "alsa_output.usb-headphones".to_string(),
        label: "USB Headphones".to_string(),
        profile: SoundProfile {
            equalizer_enabled: true,
            equalizer_bands: [3.0, 2.0, 1.0, 0.0, 0.0, 0.0, 0.0, -1.0, -2.0, -3.0],
            equalizer_preamp_db: preamp_db,
            auto_eq_name: Some("Sennheiser HD 600".to_string()),
            parametric_eq: Default::default(),
            crossfeed: Default::default(),
            replaygain: Default::default(),
        },
    }
}

#[tokio::test]
async fn a_saved_sound_profile_reads_back_unchanged_and_saving_again_replaces_it() {
    let db = setup_test_db().await;
    assert_eq!(
        db.get_device_sound_profile("alsa_output.usb-headphones")
            .await
            .unwrap(),
        None
    );

    db.save_device_sound_profile(&headphones(-4.0))
        .await
        .unwrap();
    db.save_device_sound_profile(&headphones(-6.5))
        .await
        .unwrap();

    assert_eq!(
        db.get_device_sound_profile("alsa_output.usb-headphones")
            .await
            .unwrap(),
        Some(headphones(-6.5))
    );
    assert_eq!(db.list_device_sound_profiles().await.unwrap().len(), 1);
}

#[tokio::test]
async fn forgetting_a_device_removes_only_its_profile() {
    let db = setup_test_db().await;
    db.save_device_sound_profile(&headphones(-4.0))
        .await
        .unwrap();
    let speakers = DeviceSoundProfile {
        device: "alsa_output.speakers".to_string(),
        label: "Speakers".to_string(),
        ..headphones(0.0)
    };
    db.save_device_sound_profile(&speakers).await.unwrap();

    assert!(
        db.delete_device_sound_profile("alsa_output.usb-headphones")
            .await
            .unwrap()
    );
    assert!(
        !db.delete_device_sound_profile("alsa_output.usb-headphones")
            .await
            .unwrap()
    );
    assert_eq!(
        db.list_device_sound_profiles().await.unwrap(),
        vec![("alsa_output.speakers".to_string(), "Speakers".to_string())]
    );
}
