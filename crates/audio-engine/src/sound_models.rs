//! The CLAP models behind "Sounds like this" and "Describe a playlist": catalogue entries and
//! where their files live.
//!
//! Source: the ONNX export `Xenova/larger_clap_music_and_speech` of
//! `laion/larger_clap_music_and_speech` (Apache-2.0), pinned to one revision.

use domain::analysis::{AiModelFile, AiModelInfo, AiTaskType};
use std::path::Path;

/// Audio encoder: needed to analyse songs.
pub const SOUND_MODEL_ID: &str = "clap_sound";
/// Text encoder: needed to match songs against a description.
pub const TEXT_MODEL_ID: &str = "clap_text";

const SOURCE: &str = "https://huggingface.co/Xenova/larger_clap_music_and_speech/resolve/e9fd5ac1dbf3280936a7fc3ec8a020453ff184db";

/// The catalogue entry of a model, if all its files are on disk.
pub fn installed_model(id: &str) -> Option<AiModelInfo> {
    crate::model_manager::list_available_models()
        .into_iter()
        .find(|model| model.id == id && model.is_installed)
}

pub(crate) fn sound_models(models_dir: &Path) -> Vec<AiModelInfo> {
    let local = |name: &str| models_dir.join(name).to_string_lossy().to_string();
    let companion = |name: &str, remote: &str, file_size: u64, git_blob_sha1: &str| AiModelFile {
        file_path: local(name),
        file_size,
        download_url: format!("{SOURCE}/{remote}"),
        git_blob_sha1: git_blob_sha1.to_string(),
    };

    vec![
        AiModelInfo {
            id: SOUND_MODEL_ID.to_string(),
            name: "CLAP Music (Sounds Like This)".to_string(),
            task_type: AiTaskType::SoundSimilarity,
            file_path: local("clap_audio.onnx"),
            file_size: 78_155_433,
            sha256: "021dd4fb962b4ed20cc3a6730b09e0ccf9f9c49931047032118a3b64828513a6".to_string(),
            license: "Apache-2.0".to_string(),
            download_url: Some(format!("{SOURCE}/onnx/audio_model_quantized.onnx")),
            is_installed: false,
            description: "Compares how songs sound, for song radio and Autoplay.".to_string(),
            companions: Vec::new(),
        },
        AiModelInfo {
            id: TEXT_MODEL_ID.to_string(),
            name: "CLAP Text (Describe a Playlist)".to_string(),
            task_type: AiTaskType::SoundDescription,
            file_path: local("clap_text.onnx"),
            file_size: 126_603_262,
            sha256: "8f9f29c5f6adee917553d4b3a70729c731c0d18b88efca0ae67c1a1fc278f3b6".to_string(),
            license: "Apache-2.0".to_string(),
            download_url: Some(format!("{SOURCE}/onnx/text_model_quantized.onnx")),
            is_installed: false,
            description: "Finds songs that sound like a description in English.".to_string(),
            companions: vec![
                companion(
                    "clap_vocab.json",
                    "vocab.json",
                    798_293,
                    "4ebe4bb3f3114daf2e4cc349f24873a1175a35d7",
                ),
                companion(
                    "clap_merges.txt",
                    "merges.txt",
                    456_318,
                    "226b0752cac7789c48f0cb3ec53eda48b7be36cc",
                ),
            ],
        },
    ]
}
