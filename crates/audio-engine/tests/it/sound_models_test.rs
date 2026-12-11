use audio_engine::sound_models::{SOUND_MODEL_ID, TEXT_MODEL_ID};
use audio_engine::{get_default_model_catalog, git_blob_sha1, install_checked_file};

#[test]
fn both_sound_models_are_pinned_and_permissively_licensed() {
    let catalog = get_default_model_catalog();
    for id in [SOUND_MODEL_ID, TEXT_MODEL_ID] {
        let model = catalog.iter().find(|m| m.id == id).expect(id);
        assert_eq!(model.license, "Apache-2.0");
        assert_eq!(model.sha256.len(), 64);
        let url = model.download_url.as_deref().expect("download URL");
        let urls = model.companions.iter().map(|c| c.download_url.as_str());
        for url in urls.chain([url]) {
            assert!(url.starts_with("https://huggingface.co/"));
            assert!(!url.contains("/resolve/main/"), "pin a revision: {url}");
        }
        assert!(model.companions.iter().all(|c| c.git_blob_sha1.len() == 40));
    }
}

/// `git hash-object` of a file containing "hello\n".
const HELLO_BLOB: &str = "ce013625030ba8dba906f756967f9e9ca394464a";

#[test]
fn a_downloaded_file_is_installed_only_when_its_checksum_matches() {
    let dir = std::env::temp_dir().join(format!("auralune-install-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (downloaded, installed) = (dir.join("file.unchecked"), dir.join("file.txt"));

    std::fs::write(&downloaded, "tampered\n").unwrap();
    assert!(install_checked_file(&downloaded, &installed, HELLO_BLOB).is_err());
    assert!(!downloaded.exists() && !installed.exists());

    std::fs::write(&downloaded, "hello\n").unwrap();
    assert_eq!(git_blob_sha1(&downloaded).unwrap(), HELLO_BLOB);
    install_checked_file(&downloaded, &installed, HELLO_BLOB).unwrap();
    assert!(installed.exists() && !downloaded.exists());

    std::fs::remove_dir_all(&dir).unwrap();
}
