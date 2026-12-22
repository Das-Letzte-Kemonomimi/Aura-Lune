use auralune_desktop::commands::dialogs::{dialog_outcome, DialogOutcome};
use auralune_desktop::commands::library_refresh::validate_library_folder;
use std::path::Path;

#[test]
fn only_existing_absolute_directories_below_the_filesystem_root_become_library_folders() {
    let dir = std::env::temp_dir().join(format!("auralune_folder_check_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("track.flac");
    std::fs::write(&file, b"x").unwrap();

    assert_eq!(
        validate_library_folder(&dir).unwrap(),
        domain::paths::strip_verbatim_prefix(dir.canonicalize().unwrap())
    );
    assert!(validate_library_folder(&file).is_err());
    assert!(validate_library_folder(Path::new("/")).is_err());
    assert!(validate_library_folder(Path::new("relative/music")).is_err());
    assert!(validate_library_folder(&dir.join("missing")).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cancelling_a_dialog_is_not_a_failure_of_the_program() {
    assert_eq!(
        dialog_outcome(Some(0), "/home/me/Music\n"),
        DialogOutcome::Picked("/home/me/Music".to_string())
    );
    assert_eq!(dialog_outcome(Some(1), ""), DialogOutcome::Cancelled);
    assert_eq!(dialog_outcome(Some(255), ""), DialogOutcome::Failed);
    assert_eq!(dialog_outcome(None, ""), DialogOutcome::Failed);
}
