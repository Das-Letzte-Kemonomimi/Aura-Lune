//! Smart playlists in the profile backup.

use auralune_desktop::commands::integrations::{
    export_smart_playlists, restore_smart_playlists, ProfileBackupDto, SmartPlaylistExportDto,
};
use domain::smart_playlist::SmartRules;
use storage::Database;

#[tokio::test]
async fn smart_playlists_survive_a_backup_and_restore() {
    let old = Database::new_in_memory().await.unwrap();
    let rules = SmartRules {
        limit: Some(10),
        ..SmartRules::default()
    };
    old.save_smart_playlist(None, "Ten", &rules).await.unwrap();
    let json = serde_json::to_string(&export_smart_playlists(&old).await.unwrap()).unwrap();
    let backup: Vec<SmartPlaylistExportDto> = serde_json::from_str(&json).unwrap();

    let new = Database::new_in_memory().await.unwrap();
    assert_eq!(restore_smart_playlists(&new, &backup).await, 1);
    let restored = new.list_smart_playlists().await.unwrap();
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0].name, "Ten");
    assert_eq!(restored[0].rules, rules);

    // A playlist that is already there is left alone.
    assert_eq!(restore_smart_playlists(&new, &backup).await, 0);
    assert_eq!(new.list_smart_playlists().await.unwrap().len(), 1);
}

#[test]
fn a_backup_made_before_smart_playlists_still_loads() {
    let json = r#"{"version":"2.5.0","exported_at_timestamp":0,
        "dsp_presets":[],"themes":[],"playlists":[]}"#;
    let backup: ProfileBackupDto = serde_json::from_str(json).unwrap();
    assert!(backup.smart_playlists.is_empty());
}
